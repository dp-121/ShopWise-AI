import mongoose from "mongoose";
import Invoice from "../../models/Invoice.js";
import Order from "../../models/Order.js";
import User from "../../models/User.js";
import { appendAuditEvent } from "../audit.service.js";
import { httpError } from "../../utils/httpError.js";
import { withMongoTransaction } from "../../utils/mongoTransactions.js";
import { invoiceUploadFieldsSchema } from "../../validators/invoice.schemas.js";
import {
  parseInvoiceDocument,
  verifyAndHashInvoiceFile,
} from "./documentParser.service.js";
import { removeInvoiceFile } from "./storage.service.js";

function validationError(error) {
  return httpError(
    400,
    "VALIDATION_ERROR",
    "Invoice upload fields are invalid.",
    error.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    })),
  );
}

function sameId(left, right) {
  return left?.toString().toLowerCase() === right?.toString().toLowerCase();
}

export async function authorizeInvoiceUploadFields(user, fields) {
  const parsed = invoiceUploadFieldsSchema.safeParse(fields);
  if (!parsed.success) {
    throw validationError(parsed.error);
  }

  const { customerId: requestedCustomerId, orderId } = parsed.data;
  let customer;
  let order = null;

  if (user.role === "CUSTOMER") {
    if (requestedCustomerId) {
      throw httpError(400, "PROTECTED_FIELD", "Customers cannot select an invoice owner.");
    }
    customer = { _id: user._id };
  } else if (user.role === "ADMIN") {
    if (!requestedCustomerId) {
      throw httpError(400, "CUSTOMER_REQUIRED", "A customerId is required for staff uploads.");
    }
    customer = await User.findOne({
      _id: requestedCustomerId,
      role: "CUSTOMER",
    }).select("_id");
    if (!customer) {
      throw httpError(404, "CUSTOMER_NOT_FOUND", "The requested customer was not found.");
    }
  } else if (user.role === "SUPPORT_AGENT") {
    if (!orderId) {
      throw httpError(
        403,
        "FORBIDDEN",
        "Support agents must upload an invoice for an order assigned to them.",
      );
    }
    order = await Order.findOne({
      _id: orderId,
      supportAssigneeId: user._id,
    }).select("customerId");
    if (!order) {
      throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
    }
    if (requestedCustomerId && !sameId(requestedCustomerId, order.customerId)) {
      throw httpError(403, "FORBIDDEN", "The upload customer does not match the authorized order.");
    }
    customer = { _id: order.customerId };
  } else {
    throw httpError(403, "FORBIDDEN", "You are not authorized to upload invoices.");
  }

  if (orderId && !order) {
    const filter = { _id: orderId };
    if (user.role === "CUSTOMER") {
      filter.customerId = user._id;
    }
    order = await Order.findOne(filter).select("customerId supportAssigneeId");
    if (!order) {
      throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
    }
    if (!sameId(order.customerId, customer._id)) {
      throw httpError(
        user.role === "ADMIN" ? 409 : 404,
        user.role === "ADMIN" ? "ORDER_CUSTOMER_MISMATCH" : "ORDER_NOT_FOUND",
        user.role === "ADMIN"
          ? "The order does not belong to the selected customer."
          : "The requested order was not found.",
      );
    }
  }

  return {
    customerId: customer._id,
    orderId: order?._id || null,
  };
}

function toInvoiceDto(invoice) {
  return {
    id: invoice._id.toString(),
    customerId: invoice.customerId.toString(),
    orderId: invoice.orderId?.toString() || null,
    uploadedBy: invoice.uploadedBy.toString(),
    originalFileName: invoice.originalFileName,
    mimeType: invoice.mimeType,
    fileSize: invoice.fileSize,
    documentStatus: invoice.documentStatus,
    parserMetadata: {
      status: invoice.parserMetadata.status,
      pageCount: invoice.parserMetadata.pageCount,
      extractedCharacterCount: invoice.parserMetadata.extractedCharacterCount,
      textTruncated: invoice.parserMetadata.textTruncated,
    },
    missingFields: invoice.missingFields,
    validationStatus: invoice.validationStatus,
    ocrStatus: invoice.ocrStatus,
    createdAt: invoice.createdAt,
    updatedAt: invoice.updatedAt,
  };
}

function auditSummary(invoice) {
  return {
    mimeType: invoice.mimeType,
    fileSize: invoice.fileSize,
    documentStatus: invoice.documentStatus,
    validationStatus: invoice.validationStatus,
    parserStatus: invoice.parserMetadata.status,
    hasOrder: Boolean(invoice.orderId),
  };
}

async function findAuthorizedInvoice(id, user) {
  if (user.role === "ADMIN") {
    return Invoice.findById(id);
  }
  if (user.role === "CUSTOMER") {
    return Invoice.findOne({ _id: id, customerId: user._id });
  }
  if (user.role === "SUPPORT_AGENT") {
    const assignedOrderIds = await Order.distinct("_id", {
      supportAssigneeId: user._id,
    });
    return Invoice.findOne({
      _id: id,
      orderId: { $in: assignedOrderIds },
    });
  }
  return null;
}

async function canAccessInvoice(invoice, user) {
  if (user.role === "ADMIN") {
    return true;
  }
  if (user.role === "CUSTOMER") {
    return sameId(invoice.customerId, user._id);
  }
  return Boolean(
    user.role === "SUPPORT_AGENT" &&
      invoice.orderId &&
      (await Order.exists({
        _id: invoice.orderId,
        supportAssigneeId: user._id,
      })),
  );
}

async function recordUploadRejection(request, reasonCode) {
  await appendAuditEvent({
    request,
    action: "INVOICE_UPLOAD_REJECTED",
    entityType: "INVOICE",
    entityId: null,
    outcome: "FAILURE",
    metadata: { reasonCode },
  });
}

async function recordDuplicateAttempt(request, invoice) {
  await appendAuditEvent({
    request,
    action: "INVOICE_DUPLICATE_UPLOAD",
    entityType: "INVOICE",
    entityId: invoice._id,
    outcome: "FAILURE",
    metadata: { reasonCode: "DUPLICATE_HASH" },
  });
  const priorInvoiceId = (await canAccessInvoice(invoice, request.user))
    ? invoice._id.toString()
    : null;
  throw httpError(
    409,
    "INVOICE_DUPLICATE",
    "This file has already been uploaded by this customer.",
    priorInvoiceId ? [{ field: "priorInvoiceId", value: priorInvoiceId }] : [],
  );
}

async function removeUploadOnFailure(file, request, keepFile) {
  if (!keepFile) {
    await removeInvoiceFile(file.path, request.requestId);
  }
}

export async function createInvoiceUpload(request) {
  const file = request.file;
  if (!file) {
    throw httpError(400, "FILE_REQUIRED", "A single invoice file is required.");
  }

  let keepFile = false;
  let persistenceAttempted = false;
  const invoiceId = new mongoose.Types.ObjectId();

  try {
    const authorization = await authorizeInvoiceUploadFields(request.user, request.body);
    const verifiedFile = await verifyAndHashInvoiceFile(
      file,
      request.invoiceMimeType,
    );
    const duplicate = await Invoice.findOne({
      customerId: authorization.customerId,
      sourceSha256: verifiedFile.sourceSha256,
    });
    if (duplicate) {
      await recordDuplicateAttempt(request, duplicate);
    }

    const parserMetadata = await parseInvoiceDocument(
      file.path,
      verifiedFile.mimeType,
      request.requestId,
    );
    const invoiceData = {
      _id: invoiceId,
      customerId: authorization.customerId,
      orderId: authorization.orderId,
      uploadedBy: request.user._id,
      originalFileName: file.originalname,
      storedFileKey: file.filename,
      mimeType: verifiedFile.mimeType,
      fileSize: file.size,
      documentStatus: parserMetadata.status === "PARSING_FAILED" ? "PARSING_FAILED" : "UPLOADED",
      parserMetadata: {
        status: parserMetadata.status,
        pageCount: parserMetadata.pageCount,
        extractedCharacterCount: parserMetadata.extractedCharacterCount,
        textTruncated: parserMetadata.textTruncated,
      },
      extractedData: {},
      missingFields: authorization.orderId ? [] : ["orderId"],
      contradictions: [],
      validationStatus: authorization.orderId ? "PENDING" : "NEEDS_CLARIFICATION",
      ocrStatus: parserMetadata.ocrStatus,
      sourceSha256: verifiedFile.sourceSha256,
      chunkIds: [],
      aiWorkflowIds: [],
    };

    persistenceAttempted = true;
    try {
      const invoice = await withMongoTransaction(async (session) => {
        const [created] = await Invoice.create(
          [invoiceData],
          session ? { session } : {},
        );
        await appendAuditEvent({
          request,
          action: "INVOICE_UPLOADED",
          entityType: "INVOICE",
          entityId: created._id,
          afterSummary: auditSummary(created),
          metadata: { parserStatus: parserMetadata.status },
          session,
        });
        return created;
      });
      keepFile = true;
      return toInvoiceDto(invoice);
    } catch (error) {
      if (error?.code === 11000) {
        const concurrentDuplicate = await Invoice.findOne({
          customerId: authorization.customerId,
          sourceSha256: verifiedFile.sourceSha256,
        });
        if (concurrentDuplicate) {
          await recordDuplicateAttempt(request, concurrentDuplicate);
        }
      }

      if (persistenceAttempted) {
        try {
          keepFile = Boolean(await Invoice.exists({ _id: invoiceId }));
        } catch {
          keepFile = true;
          console.error(
            `[invoice] Persistence state unavailable request=${request.requestId || "unknown"} category=PERSISTENCE_STATUS_UNKNOWN.`,
          );
        }
      }
      throw error;
    }
  } catch (error) {
    if (
      ["EMPTY_FILE", "INVALID_FILE_CONTENT", "FILE_SIGNATURE_MISMATCH"].includes(
        error?.code,
      )
    ) {
      await recordUploadRejection(request, error.code);
    }
    throw error;
  } finally {
    await removeUploadOnFailure(file, request, keepFile);
  }
}

export async function listInvoices(query, user) {
  const filter = {};
  if (query.validationStatus) {
    filter.validationStatus = query.validationStatus;
  }

  if (user.role === "CUSTOMER") {
    filter.customerId = user._id;
  } else if (user.role === "SUPPORT_AGENT") {
    filter.orderId = {
      $in: await Order.distinct("_id", { supportAssigneeId: user._id }),
    };
  }

  const skip = (query.page - 1) * query.limit;
  const [invoices, total] = await Promise.all([
    Invoice.find(filter)
      .sort({ [query.sortBy]: query.sortOrder === "asc" ? 1 : -1 })
      .skip(skip)
      .limit(query.limit)
      .lean(),
    Invoice.countDocuments(filter),
  ]);
  return {
    items: invoices.map(toInvoiceDto),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

export async function getInvoice(id, user) {
  const invoice = await findAuthorizedInvoice(id, user);
  if (!invoice) {
    throw httpError(404, "INVOICE_NOT_FOUND", "The requested invoice was not found.");
  }
  return {
    ...toInvoiceDto(invoice),
    extractedData: invoice.extractedData || {},
    contradictions: invoice.contradictions || [],
  };
}

export async function findAuthorizedInvoiceDocument(id, user) {
  return findAuthorizedInvoice(id, user);
}

async function findAuthorizedOrder(orderId, user) {
  if (user.role === "ADMIN") {
    return Order.findById(orderId).select("customerId supportAssigneeId");
  }
  if (user.role === "CUSTOMER") {
    return Order.findOne({ _id: orderId, customerId: user._id }).select("customerId");
  }
  if (user.role === "SUPPORT_AGENT") {
    return Order.findOne({
      _id: orderId,
      supportAssigneeId: user._id,
    }).select("customerId supportAssigneeId");
  }
  return null;
}

async function recordAssociationDenied(request, invoiceId, reasonCode) {
  await appendAuditEvent({
    request,
    action: "INVOICE_ASSOCIATION_DENIED",
    entityType: "INVOICE",
    entityId: invoiceId,
    outcome: "FAILURE",
    metadata: { reasonCode },
  });
}

export async function associateInvoiceOrder(request, invoiceId, orderId) {
  if (request.user.role === "SUPPORT_AGENT") {
    await recordAssociationDenied(request, invoiceId, "ROLE_NOT_ALLOWED");
    throw httpError(
      403,
      "FORBIDDEN",
      "Support agents are not authorized to associate invoices with orders.",
    );
  }
  if (!["ADMIN", "CUSTOMER"].includes(request.user.role)) {
    throw httpError(403, "FORBIDDEN", "You are not authorized to associate invoices.");
  }

  const invoice = await findAuthorizedInvoice(invoiceId, request.user);
  if (!invoice) {
    await recordAssociationDenied(request, invoiceId, "INVOICE_NOT_ACCESSIBLE");
    throw httpError(404, "INVOICE_NOT_FOUND", "The requested invoice was not found.");
  }

  if (invoice.orderId) {
    if (sameId(invoice.orderId, orderId)) {
      return toInvoiceDto(invoice);
    }
    throw httpError(
      409,
      "INVOICE_ALREADY_ASSOCIATED",
      "The invoice is already associated with an order.",
    );
  }

  const order = await findAuthorizedOrder(orderId, request.user);
  if (!order) {
    await recordAssociationDenied(request, invoice._id, "ORDER_NOT_ACCESSIBLE");
    throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
  }
  if (!sameId(order.customerId, invoice.customerId)) {
    await recordAssociationDenied(request, invoice._id, "ORDER_CUSTOMER_MISMATCH");
    throw httpError(
      request.user.role === "ADMIN" ? 409 : 404,
      request.user.role === "ADMIN" ? "ORDER_CUSTOMER_MISMATCH" : "ORDER_NOT_FOUND",
      request.user.role === "ADMIN"
        ? "The order does not belong to this invoice's customer."
        : "The requested order was not found.",
    );
  }

  try {
    const updated = await withMongoTransaction(async (session) => {
      const associated = await Invoice.findOneAndUpdate(
        { _id: invoice._id, customerId: invoice.customerId, orderId: null },
        {
          $set: { orderId: order._id, validationStatus: "PENDING" },
          $pull: { missingFields: "orderId" },
        },
        { new: true, runValidators: true, session },
      );
      if (!associated) {
        throw httpError(
          409,
          "INVOICE_ASSOCIATION_CONFLICT",
          "The invoice association changed before the update completed.",
        );
      }

      await appendAuditEvent({
        request,
        action: "INVOICE_ORDER_ASSOCIATED",
        entityType: "INVOICE",
        entityId: associated._id,
        beforeSummary: auditSummary(invoice),
        afterSummary: auditSummary(associated),
        metadata: { orderId: order._id.toString() },
        session,
      });
      return associated;
    });
    return toInvoiceDto(updated);
  } catch (error) {
    if (error?.code === "INVOICE_ASSOCIATION_CONFLICT") {
      const current = await findAuthorizedInvoice(invoice._id, request.user);
      if (current?.orderId && sameId(current.orderId, order._id)) {
        return toInvoiceDto(current);
      }
      throw httpError(
        409,
        "INVOICE_ASSOCIATION_CONFLICT",
        "The invoice was associated with a different order by another request.",
      );
    }
    throw error;
  }
}

export { recordUploadRejection };
