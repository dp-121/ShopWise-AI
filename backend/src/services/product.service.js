import mongoose from "mongoose";
import Product from "../models/Product.js";
import { appendAuditEvent } from "./audit.service.js";
import { httpError } from "../utils/httpError.js";
import { withMongoTransaction } from "../utils/mongoTransactions.js";

export function toProductDto(product) {
  return {
    id: product._id.toString(),
    name: product.name,
    description: product.description,
    sku: product.sku,
    priceMinorUnits: product.priceMinorUnits,
    currency: product.currency,
    stockQuantity: product.stockQuantity,
    category: product.category,
    status: product.status,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

function buildSort(query) {
  return { [query.sortBy]: query.sortOrder === "asc" ? 1 : -1 };
}

export async function listProducts(query, { isAdmin }) {
  const filter = {
    status: isAdmin ? query.status || "ACTIVE" : "ACTIVE",
  };

  if (query.category) {
    filter.category = query.category;
  }
  if (query.q) {
    filter.$text = { $search: query.q };
  }

  const skip = (query.page - 1) * query.limit;
  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort(buildSort(query))
      .skip(skip)
      .limit(query.limit)
      .lean(),
    Product.countDocuments(filter),
  ]);

  return {
    items: products.map(toProductDto),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

function productAuditSummary(product) {
  return {
    name: product.name,
    sku: product.sku,
    priceMinorUnits: product.priceMinorUnits,
    currency: product.currency,
    stockQuantity: product.stockQuantity,
    category: product.category,
    status: product.status,
  };
}

export async function createProduct(request, input) {
  try {
    const product = await withMongoTransaction(async (session) => {
      const [created] = await Product.create(
        [{ ...input, status: "ACTIVE" }],
        session ? { session } : {},
      );
      await appendAuditEvent({
        request,
        action: "PRODUCT_CREATED",
        entityType: "PRODUCT",
        entityId: created._id,
        afterSummary: productAuditSummary(created),
        session,
      });
      return created;
    });

    return product;
  } catch (error) {
    if (error?.code === 11000 && error.keyPattern?.sku) {
      throw httpError(409, "SKU_ALREADY_EXISTS", "A product with this SKU already exists.");
    }
    throw error;
  }
}

export async function updateProduct(request, id, changes) {
  try {
    const product = await withMongoTransaction(async (session) => {
      const before = await Product.findById(id).session(session);
      if (!before) {
        throw httpError(404, "PRODUCT_NOT_FOUND", "The requested product was not found.");
      }

      const updated = await Product.findOneAndUpdate(
        { _id: id },
        { $set: changes },
        { new: true, runValidators: true, session },
      );

      if (!updated) {
        throw httpError(404, "PRODUCT_NOT_FOUND", "The requested product was not found.");
      }

      await appendAuditEvent({
        request,
        action: "PRODUCT_UPDATED",
        entityType: "PRODUCT",
        entityId: updated._id,
        beforeSummary: productAuditSummary(before),
        afterSummary: productAuditSummary(updated),
        session,
      });
      return updated;
    });

    return product;
  } catch (error) {
    if (error?.code === 11000 && error.keyPattern?.sku) {
      throw httpError(409, "SKU_ALREADY_EXISTS", "A product with this SKU already exists.");
    }
    throw error;
  }
}

export async function archiveProduct(request, id) {
  if (!mongoose.isValidObjectId(id)) {
    throw httpError(400, "INVALID_IDENTIFIER", "The product identifier is invalid.");
  }

  return withMongoTransaction(async (session) => {
    const product = await Product.findById(id).session(session);
    if (!product) {
      throw httpError(404, "PRODUCT_NOT_FOUND", "The requested product was not found.");
    }
    if (product.status === "ARCHIVED") {
      return product;
    }

    const archived = await Product.findOneAndUpdate(
      { _id: id, status: "ACTIVE" },
      { $set: { status: "ARCHIVED" } },
      { new: true, runValidators: true, session },
    );

    if (!archived) {
      throw httpError(409, "PRODUCT_STATE_CONFLICT", "The product changed before it could be archived.");
    }

    await appendAuditEvent({
      request,
      action: "PRODUCT_ARCHIVED",
      entityType: "PRODUCT",
      entityId: archived._id,
      beforeSummary: productAuditSummary(product),
      afterSummary: productAuditSummary(archived),
      session,
    });
    return archived;
  });
}
