import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import Order from "../models/Order.js";
import Product from "../models/Product.js";
import User from "../models/User.js";
import { appendAuditEvent } from "./audit.service.js";
import { httpError } from "../utils/httpError.js";
import { withMongoTransaction } from "../utils/mongoTransactions.js";

const ORDER_TRANSITIONS = Object.freeze({
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["SHIPPED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
});

export function toOrderDto(order) {
  return {
    id: order._id.toString(),
    customerId: order.customerId.toString(),
    orderNumber: order.orderNumber,
    items: order.items.map((item) => ({
      productId: item.productId.toString(),
      nameSnapshot: item.nameSnapshot,
      quantity: item.quantity,
      unitPriceMinorUnits: item.unitPriceMinorUnits,
      lineTotalMinorUnits: item.lineTotalMinorUnits,
    })),
    subtotalMinorUnits: order.subtotalMinorUnits,
    taxMinorUnits: order.taxMinorUnits,
    totalMinorUnits: order.totalMinorUnits,
    paidMinorUnits: order.paidMinorUnits,
    refundedMinorUnits: order.refundedMinorUnits,
    currency: order.currency,
    status: order.status,
    paymentStatus: order.paymentStatus,
    supportAssigneeId: order.supportAssigneeId?.toString() || null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function getOrderScope(user) {
  if (user.role === "ADMIN") {
    return {};
  }
  if (user.role === "SUPPORT_AGENT") {
    return { supportAssigneeId: user._id };
  }
  return { customerId: user._id };
}

function buildSort(query) {
  return { [query.sortBy]: query.sortOrder === "asc" ? 1 : -1 };
}

function orderAuditSummary(order) {
  return {
    orderNumber: order.orderNumber,
    status: order.status,
    currency: order.currency,
    totalMinorUnits: order.totalMinorUnits,
    itemCount: order.items.length,
  };
}

function duplicateKey(error) {
  return error?.code === 11000;
}

function normalizeObjectId(value) {
  return value == null || value === "" ? null : value.toString().toLowerCase();
}

function sameRequest(existing, input) {
  const existingItems = existing.items
    .map((item) => [normalizeObjectId(item.productId), item.quantity])
    .sort(([left], [right]) => left.localeCompare(right));
  const requestedItems = input.items
    .map((item) => [normalizeObjectId(item.productId), item.quantity])
    .sort(([left], [right]) => left.localeCompare(right));

  return (
    normalizeObjectId(existing.supportAssigneeId) === normalizeObjectId(input.supportAssigneeId) &&
    JSON.stringify(existingItems) === JSON.stringify(requestedItems)
  );
}

function idempotencyConflict() {
  return httpError(
    409,
    "IDEMPOTENCY_KEY_REUSED",
    "The idempotency key was already used for a different order request.",
  );
}

async function findExistingIdempotentOrder(input) {
  if (!input.idempotencyKey) {
    return null;
  }
  return Order.findOne({
    customerId: input.customerId,
    idempotencyKey: input.idempotencyKey,
  });
}

export async function listOrders(query, user) {
  const filter = { ...getOrderScope(user) };
  if (query.status) {
    filter.status = query.status;
  }
  const skip = (query.page - 1) * query.limit;
  const [orders, total] = await Promise.all([
    Order.find(filter)
      .sort(buildSort(query))
      .skip(skip)
      .limit(query.limit)
      .lean(),
    Order.countDocuments(filter),
  ]);

  return {
    items: orders.map(toOrderDto),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

export async function getOrder(id, user) {
  const order = await Order.findOne({ _id: id, ...getOrderScope(user) }).lean();
  if (!order) {
    throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
  }
  return toOrderDto(order);
}

export async function createOrder(request, input) {
  const customer = await User.exists({
    _id: input.customerId,
    role: "CUSTOMER",
    isActive: true,
  });
  if (!customer) {
    throw httpError(404, "CUSTOMER_NOT_FOUND", "The requested customer was not found.");
  }

  if (input.supportAssigneeId) {
    const assignee = await User.exists({
      _id: input.supportAssigneeId,
      role: "SUPPORT_AGENT",
      isActive: true,
    });
    if (!assignee) {
      throw httpError(400, "INVALID_SUPPORT_ASSIGNEE", "The support assignee is invalid.");
    }
  }

  const existing = await findExistingIdempotentOrder(input);
  if (existing) {
    if (!sameRequest(existing, input)) {
      throw idempotencyConflict();
    }
    return { order: existing, reused: true };
  }

  const items = input.items.map((item) => ({
    ...item,
    productId: normalizeObjectId(item.productId),
  }));
  const products = await Product.find({
    _id: { $in: items.map((item) => item.productId) },
  });
  const productById = new Map(
    products.map((product) => [normalizeObjectId(product._id), product]),
  );

  if (products.length !== items.length) {
    throw httpError(404, "PRODUCT_NOT_FOUND", "One or more requested products were not found.");
  }

  const orderItems = items.map((item) => {
    const product = productById.get(item.productId);
    if (product.status !== "ACTIVE") {
      throw httpError(409, "PRODUCT_UNAVAILABLE", "One or more requested products are unavailable.");
    }
    if (product.stockQuantity < item.quantity) {
      throw httpError(409, "INSUFFICIENT_STOCK", "One or more products do not have sufficient stock.");
    }
    const lineTotalMinorUnits = product.priceMinorUnits * item.quantity;
    if (!Number.isSafeInteger(lineTotalMinorUnits)) {
      throw httpError(400, "ORDER_TOTAL_OUT_OF_RANGE", "The requested order total is out of range.");
    }
    return {
      productId: product._id,
      nameSnapshot: product.name,
      quantity: item.quantity,
      unitPriceMinorUnits: product.priceMinorUnits,
      lineTotalMinorUnits,
    };
  });

  const currencies = new Set(items.map((item) => productById.get(item.productId).currency));
  if (currencies.size !== 1) {
    throw httpError(400, "MIXED_CURRENCIES", "All products in an order must use the same currency.");
  }

  const subtotalMinorUnits = orderItems.reduce(
    (total, item) => total + item.lineTotalMinorUnits,
    0,
  );
  if (!Number.isSafeInteger(subtotalMinorUnits)) {
    throw httpError(400, "ORDER_TOTAL_OUT_OF_RANGE", "The requested order total is out of range.");
  }

  const orderData = {
    ...input,
    orderNumber: `SW-${randomUUID()}`,
    items: orderItems,
    subtotalMinorUnits,
    taxMinorUnits: 0,
    totalMinorUnits: subtotalMinorUnits,
    paidMinorUnits: 0,
    refundedMinorUnits: 0,
    currency: currencies.values().next().value,
    status: "PENDING",
    paymentStatus: "UNPAID",
    supportAssigneeId: input.supportAssigneeId || null,
  };

  try {
    return await withMongoTransaction(async (session) => {
      const decremented = [];
      let orderCreated = false;

      try {
        for (const item of items) {
          const result = await Product.updateOne(
            {
              _id: item.productId,
              status: "ACTIVE",
              stockQuantity: { $gte: item.quantity },
              priceMinorUnits: productById.get(item.productId).priceMinorUnits,
              currency: productById.get(item.productId).currency,
              name: productById.get(item.productId).name,
            },
            { $inc: { stockQuantity: -item.quantity } },
            session ? { session } : {},
          );
          if (result.modifiedCount !== 1) {
            throw httpError(
              409,
              "INSUFFICIENT_STOCK",
              "Product availability changed before the order could be created.",
            );
          }
          if (!session) {
            decremented.push(item);
          }
        }

        const [created] = await Order.create([orderData], session ? { session } : {});
        orderCreated = true;
        await appendAuditEvent({
          request,
          action: "ORDER_CREATED",
          entityType: "ORDER",
          entityId: created._id,
          afterSummary: orderAuditSummary(created),
          metadata: { itemCount: created.items.length },
          session,
        });
        return { order: created, reused: false };
      } catch (error) {
        if (session || orderCreated) {
          throw error;
        }

        let compensationFailed = false;
        for (const item of decremented.reverse()) {
          try {
            const result = await Product.updateOne(
              { _id: item.productId },
              { $inc: { stockQuantity: item.quantity } },
            );
            if (result.modifiedCount !== 1) {
              compensationFailed = true;
            }
          } catch {
            compensationFailed = true;
          }
        }

        if (compensationFailed) {
          console.error(
            `[orders] Inventory compensation failed request=${request.requestId} error=${error.name || "Error"}.`,
          );
          throw httpError(
            503,
            "INVENTORY_COMPENSATION_FAILED",
            "Order creation failed and inventory reconciliation requires review.",
          );
        }

        if (duplicateKey(error) && input.idempotencyKey) {
          const idempotentOrder = await findExistingIdempotentOrder(input);
          if (idempotentOrder) {
            if (!sameRequest(idempotentOrder, input)) {
              throw idempotencyConflict();
            }
            return { order: idempotentOrder, reused: true };
          }
        }
        throw error;
      }
    });
  } catch (error) {
    if (duplicateKey(error) && input.idempotencyKey) {
      const idempotentOrder = await findExistingIdempotentOrder(input);
      if (idempotentOrder) {
        if (!sameRequest(idempotentOrder, input)) {
          throw idempotencyConflict();
        }
        return { order: idempotentOrder, reused: true };
      }
    }
    throw error;
  }
}

export async function updateOrderStatus(request, id, nextStatus) {
  if (!mongoose.isValidObjectId(id)) {
    throw httpError(400, "INVALID_IDENTIFIER", "The order identifier is invalid.");
  }

  return withMongoTransaction(async (session) => {
    const current = await Order.findById(id).session(session);
    if (!current) {
      throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
    }

    if (!ORDER_TRANSITIONS[current.status].includes(nextStatus)) {
      throw httpError(
        409,
        "INVALID_ORDER_TRANSITION",
        `An order cannot transition from ${current.status} to ${nextStatus}.`,
      );
    }

    const updated = await Order.findOneAndUpdate(
      { _id: id, status: current.status },
      { $set: { status: nextStatus } },
      { new: true, runValidators: true, session },
    );
    if (!updated) {
      throw httpError(409, "ORDER_STATE_CONFLICT", "The order changed before the update completed.");
    }

    if (nextStatus === "CANCELLED") {
      const restored = [];
      try {
        for (const item of current.items) {
          const result = await Product.updateOne(
            { _id: item.productId },
            { $inc: { stockQuantity: item.quantity } },
            session ? { session } : {},
          );
          if (result.modifiedCount !== 1) {
            throw new Error("Inventory product is unavailable.");
          }
          if (!session) {
            restored.push(item);
          }
        }
      } catch (error) {
        if (!session) {
          const compensationFailures = [];
          for (const item of restored.reverse()) {
            try {
              const result = await Product.updateOne(
                { _id: item.productId, stockQuantity: { $gte: item.quantity } },
                { $inc: { stockQuantity: -item.quantity } },
              );
              if (result.modifiedCount !== 1) {
                compensationFailures.push("INVENTORY_ROLLBACK_UNCONFIRMED");
              }
            } catch {
              compensationFailures.push("INVENTORY_ROLLBACK_ERROR");
            }
          }

          try {
            const result = await Order.updateOne(
              { _id: id, status: "CANCELLED" },
              { $set: { status: current.status } },
            );
            if (result.modifiedCount !== 1) {
              compensationFailures.push("ORDER_REVERT_UNCONFIRMED");
            }
          } catch {
            compensationFailures.push("ORDER_REVERT_ERROR");
          }

          if (compensationFailures.length > 0) {
            console.error(
              `[orders] Cancellation compensation failed request=${request.requestId || "unknown"} categories=${[...new Set(compensationFailures)].join(",")}.`,
            );
            throw httpError(
              503,
              "INVENTORY_COMPENSATION_FAILED",
              "Order cancellation requires inventory reconciliation.",
            );
          }
        }
        throw error;
      }
    }

    await appendAuditEvent({
      request,
      action: "ORDER_STATUS_UPDATED",
      entityType: "ORDER",
      entityId: updated._id,
      beforeSummary: orderAuditSummary(current),
      afterSummary: orderAuditSummary(updated),
      session,
    });
    return updated;
  });
}
