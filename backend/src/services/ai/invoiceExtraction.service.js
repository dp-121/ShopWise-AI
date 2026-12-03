import { createHash } from "node:crypto";
import AIWorkflow from "../../models/AIWorkflow.js";
import Invoice from "../../models/Invoice.js";
import Order from "../../models/Order.js";
import User from "../../models/User.js";
import { appendAuditEvent } from "../audit.service.js";
import { httpError } from "../../utils/httpError.js";
import { aiGateway } from "./aiGateway.service.js";
import {
  buildInvoiceExtractionPrompt,
  invoiceExtractionPromptVersion,
} from "../../prompts/invoiceExtraction.prompt.js";
import { invoiceExtractionOutputSchema } from "./structuredOutput.service.js";
import {
  extractInvoiceDocumentText,
} from "../invoice/documentParser.service.js";
import {
  findAuthorizedInvoiceDocument,
  getInvoice,
} from "../invoice/invoice.service.js";
import { getInvoiceStoragePath } from "../invoice/storage.service.js";

const minimumReviewConfidence = 0.75;

function auditRequest(request) {
  return {
    requestId: request.requestId,
    user: request.user,
    ip: request.ip,
    get: (name) => request.get?.(name) || "",
  };
}

async function recordExtractionAudit(request, invoiceId, action, metadata = {}) {
  await appendAuditEvent({
    request: auditRequest(request),
    action,
    entityType: "INVOICE",
    entityId: invoiceId,
    outcome: action === "INVOICE_EXTRACTION_FAILED" ? "FAILURE" : "SUCCESS",
    metadata,
  });
}

function sameId(left, right) {
  return left?.toString().toLowerCase() === right?.toString().toLowerCase();
}

function normalizeText(value) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function toOrderFacts(order) {
  if (!order) {
    return null;
  }

  return {
    orderNumber: order.orderNumber,
    currency: order.currency,
    subtotalMinorUnits: order.subtotalMinorUnits,
    taxMinorUnits: order.taxMinorUnits,
    totalMinorUnits: order.totalMinorUnits,
    items: order.items.slice(0, 20).map((item) => ({
      productName: item.nameSnapshot,
      quantity: item.quantity,
      unitPriceMinorUnits: item.unitPriceMinorUnits,
      lineTotalMinorUnits: item.lineTotalMinorUnits,
    })),
    itemsTruncated: order.items.length > 20,
  };
}

async function findAuthorizedOrder(invoice, user) {
  if (!invoice.orderId) {
    return null;
  }

  const filter = { _id: invoice.orderId };
  if (user.role === "CUSTOMER") {
    filter.customerId = invoice.customerId;
  } else if (user.role === "SUPPORT_AGENT") {
    filter.supportAssigneeId = user._id;
  }

  const order = await Order.findOne(filter)
    .select(
      "customerId orderNumber currency subtotalMinorUnits taxMinorUnits totalMinorUnits items.nameSnapshot items.quantity items.unitPriceMinorUnits items.lineTotalMinorUnits",
    )
    .lean();
  if (!order) {
    throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
  }

  if (!sameId(order.customerId, invoice.customerId) && user.role !== "ADMIN") {
    throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
  }

  return order;
}

function orderDiscrepancies(result, orderFacts, customerName, customerMatches) {
  if (!orderFacts) {
    return [];
  }

  const discrepancies = [];
  const add = (field, code) => {
    discrepancies.push({ field, code });
  };

  if (!customerMatches) {
    add("buyerName", "CUSTOMER_MISMATCH");
  } else if (
    result.buyer.name &&
    customerName &&
    normalizeText(result.buyer.name) !== normalizeText(customerName)
  ) {
    add("buyerName", "BUYER_CUSTOMER_MISMATCH");
  }

  if (
    result.orderReference &&
    normalizeText(result.orderReference) !== normalizeText(orderFacts.orderNumber)
  ) {
    add("orderReference", "ORDER_REFERENCE_MISMATCH");
  }
  if (result.currency.code && result.currency.code !== orderFacts.currency) {
    add("currency", "CURRENCY_MISMATCH");
  }
  if (
    result.subtotal.minorUnits !== null &&
    result.subtotal.minorUnits !== orderFacts.subtotalMinorUnits
  ) {
    add("subtotal", "AMOUNT_MISMATCH");
  }
  if (
    result.tax.minorUnits !== null &&
    result.tax.minorUnits !== orderFacts.taxMinorUnits
  ) {
    add("tax", "AMOUNT_MISMATCH");
  }
  if (
    result.total.minorUnits !== null &&
    result.total.minorUnits !== orderFacts.totalMinorUnits
  ) {
    add("total", "AMOUNT_MISMATCH");
  }

  const matchedOrderItems = new Set();
  for (const item of result.lineItems) {
    const itemName = normalizeText(item.description);
    const matchIndex = orderFacts.items.findIndex(
      (orderItem, index) =>
        !matchedOrderItems.has(index) &&
        normalizeText(orderItem.productName) === itemName,
    );
    const consistency = consistencyIssues(result);
    if (matchIndex < 0) {
      add("lineItems", "ITEM_NOT_IN_ORDER");
      continue;
    }

    matchedOrderItems.add(matchIndex);
    const orderItem = orderFacts.items[matchIndex];
    if (item.quantity !== null && item.quantity !== orderItem.quantity) {
      add("lineItems", "QUANTITY_MISMATCH");
    }
    if (
      item.unitPrice.minorUnits !== null &&
      item.unitPrice.minorUnits !== orderItem.unitPriceMinorUnits
    ) {
      add("lineItems", "AMOUNT_MISMATCH");
    }
    if (
      item.lineTotal.minorUnits !== null &&
      item.lineTotal.minorUnits !== orderItem.lineTotalMinorUnits
    ) {
      add("lineItems", "AMOUNT_MISMATCH");
    }
  }

  return discrepancies.slice(0, 30);
}

function consistencyIssues(result) {
  const issues = [];
  if (
    result.subtotal.minorUnits !== null &&
    result.tax.minorUnits !== null &&
    result.total.minorUnits !== null &&
    result.subtotal.minorUnits + result.tax.minorUnits !== result.total.minorUnits
  ) {
    issues.push({ field: "total", code: "TOTALS_MISMATCH" });
  }

  if (
    result.lineItems.length > 0 &&
    result.lineItems.every((item) => item.lineTotal.minorUnits !== null) &&
    result.subtotal.minorUnits !== null
  ) {
    const lineTotal = result.lineItems.reduce(
      (sum, item) => sum + item.lineTotal.minorUnits,
      0,
    );
    if (Number.isSafeInteger(lineTotal) && lineTotal !== result.subtotal.minorUnits) {
      issues.push({ field: "subtotal", code: "LINE_ITEMS_SUBTOTAL_MISMATCH" });
    }
  }
  return issues;
}

function normalizeExtraction(result, input) {
  const missingFields = new Set(result.missingFields);
  const addMissing = (field, missing) => {
    if (missing) {
      missingFields.add(field);
    }
  };

  addMissing("invoiceNumber", !result.invoiceNumber);
  addMissing("invoiceDate", !result.invoiceDate.isoDate);
  addMissing("sellerName", !result.seller.name);
  addMissing("buyerName", !result.buyer.name);
  addMissing("currency", !result.currency.code);
  addMissing("subtotal", result.subtotal.minorUnits === null);
  addMissing("tax", result.tax.minorUnits === null);
  addMissing("total", result.total.minorUnits === null);
  addMissing("lineItems", result.lineItems.length === 0);
  addMissing("orderId", !input.order);

  const discrepancies = orderDiscrepancies(
    result,
    input.order,
    input.customerName,
    input.customerMatches,
  );
  const consistency = consistencyIssues(result);
  const normalizationNeedsReview =
    (result.invoiceDate.originalValue !== null && result.invoiceDate.isoDate === null) ||
    [result.subtotal, result.tax, result.total].some(
      (amount) => amount.originalValue !== null && amount.minorUnits === null,
    ) ||
    result.lineItems.some((item) =>
      [item.unitPrice, item.lineTotal].some(
        (amount) => amount.originalValue !== null && amount.minorUnits === null,
      ),
    );

  return {
    ...result,
    missingFields: [...missingFields].sort(),
    orderDiscrepancies: discrepancies,
    consistencyIssues: consistency,
    requiresHumanReview:
      result.requiresHumanReview ||
      result.confidence < minimumReviewConfidence ||
      result.contradictions.length > 0 ||
      discrepancies.length > 0 ||
      consistency.length > 0 ||
      normalizationNeedsReview ||
      Boolean(input.textTruncated) ||
      Boolean(input.order?.itemsTruncated),
  };
}

function comparableExtraction(result) {
  return {
    invoiceNumber: result.invoiceNumber,
    invoiceDate: result.invoiceDate,
    seller: result.seller,
    buyer: result.buyer,
    currency: result.currency,
    subtotal: result.subtotal,
    tax: result.tax,
    total: result.total,
    lineItems: result.lineItems,
    orderReference: result.orderReference,
    missingFields: [...result.missingFields].sort(),
    contradictions: result.contradictions,
    orderDiscrepancies: result.orderDiscrepancies,
    consistencyIssues: result.consistencyIssues,
  };
}

function evaluateExtraction({
  primaryResult,
  verificationResult,
  agreement,
  hasVerifier,
  status,
  errorCode,
}) {
  const needsReview = (result) =>
    !result ||
    result.requiresHumanReview ||
    result.confidence < minimumReviewConfidence ||
    result.contradictions.length > 0 ||
    result.orderDiscrepancies.length > 0 ||
    result.consistencyIssues.length > 0;

  if (
    hasVerifier &&
    (agreement === "DISAGREEMENT" ||
      status === "NEEDS_REVIEW" ||
      agreement === "NEEDS_REVIEW")
  ) {
    return { status: "NEEDS_REVIEW", agreement, errorCode };
  }

  const reviewRequired =
    needsReview(primaryResult) ||
    (hasVerifier && needsReview(verificationResult));
  return {
    status: reviewRequired ? "NEEDS_REVIEW" : "SUCCEEDED",
    agreement: hasVerifier ? agreement : "NOT_REQUIRED",
    errorCode,
  };
}

function extractionFingerprint(input) {
  return createHash("sha256")
    .update(invoiceExtractionPromptVersion)
    .update("\n")
    .update(JSON.stringify(input))
    .digest("hex");
}

function workflowDto(workflow) {
  return {
    id: workflow._id.toString(),
    promptVersion: workflow.promptVersion,
    status: workflow.status,
    selectedRoute: workflow.selectedRoute,
    primaryResult: workflow.primaryResult,
    verificationResult: workflow.verificationResult,
    agreement: workflow.agreement,
    retryCount: workflow.retryCount,
    budgetDecision: workflow.budgetDecision,
    errorCode: workflow.errorCode,
    createdAt: workflow.createdAt,
  };
}

function validationStatus(result, workflowStatus) {
  if (workflowStatus === "NEEDS_REVIEW" || result.requiresHumanReview) {
    return "NEEDS_REVIEW";
  }
  return result.missingFields.length > 0 ? "NEEDS_CLARIFICATION" : "EXTRACTED";
}

async function recordPreflightFailure(request, invoiceId, error) {
  await recordExtractionAudit(request, invoiceId, "INVOICE_EXTRACTION_FAILED", {
    errorCategory: error.code || "INVOICE_EXTRACTION_FAILED",
  });
}

export async function analyzeInvoice(request, invoiceId) {
  const { user } = request;
  if (!["ADMIN", "SUPPORT_AGENT", "CUSTOMER"].includes(user.role)) {
    const error = httpError(403, "FORBIDDEN", "You are not authorized to analyze this invoice.");
    await recordPreflightFailure(request, invoiceId, error);
    throw error;
  }

  const invoice = await findAuthorizedInvoiceDocument(invoiceId, user);
  if (!invoice) {
    const error = httpError(404, "INVOICE_NOT_FOUND", "The requested invoice was not found.");
    await recordPreflightFailure(request, invoiceId, error);
    throw error;
  }

  let document;
  try {
    const filePath = getInvoiceStoragePath(invoice.storedFileKey);
    document = await extractInvoiceDocumentText(
      filePath,
      invoice.mimeType,
      request.requestId,
    );
  } catch (error) {
    await recordPreflightFailure(request, invoice._id, error);
    throw error;
  }

  if (invoice.mimeType.startsWith("image/")) {
    const error = httpError(
      422,
      "OCR_NOT_IMPLEMENTED",
      "Image invoice extraction requires OCR, which is not available yet.",
    );
    await recordPreflightFailure(request, invoice._id, error);
    throw error;
  }
  if (document.metadata.ocrStatus === "REQUIRED_NOT_IMPLEMENTED") {
    const error = httpError(
      422,
      "OCR_NOT_IMPLEMENTED",
      "This invoice has no embedded text and requires OCR, which is not available yet.",
    );
    await recordPreflightFailure(request, invoice._id, error);
    throw error;
  }
  if (document.metadata.status === "PARSING_FAILED" || !document.text) {
    const error = httpError(
      422,
      "INVOICE_TEXT_UNAVAILABLE",
      "No usable invoice text is available for extraction.",
    );
    await recordPreflightFailure(request, invoice._id, error);
    throw error;
  }

  let order;
  try {
    order = await findAuthorizedOrder(invoice, user);
  } catch (error) {
    await recordPreflightFailure(request, invoice._id, error);
    throw error;
  }
  const orderFacts = toOrderFacts(order);
  const customer = await User.findById(invoice.customerId).select("name").lean();
  const input = {
    invoiceText: document.text,
    textTruncated: document.metadata.textTruncated,
    order: orderFacts,
  };
  const normalizationContext = {
    ...input,
    customerName: customer?.name || null,
    customerMatches: !order || sameId(order.customerId, invoice.customerId),
  };
  const fingerprint = extractionFingerprint(input);

  if (invoice.extractionFingerprint === fingerprint) {
    const cachedWorkflow = await AIWorkflow.findOne({
      _id: { $in: invoice.aiWorkflowIds },
      workflowType: "INVOICE_EXTRACTION",
      entityType: "INVOICE",
      entityId: invoice._id,
      status: { $in: ["SUCCEEDED", "NEEDS_REVIEW"] },
    })
      .sort({ createdAt: -1 })
      .lean();
    if (cachedWorkflow) {
      return {
        invoice: await getInvoice(invoice._id, user),
        workflow: workflowDto(cachedWorkflow),
        reused: true,
      };
    }
  }

  const onWorkflowCreated = async (workflow) => {
    const currentInvoice = await findAuthorizedInvoiceDocument(invoice._id, user);
    if (
      !currentInvoice ||
      currentInvoice.storedFileKey !== invoice.storedFileKey ||
      !sameId(currentInvoice.orderId, invoice.orderId)
    ) {
      throw httpError(404, "INVOICE_NOT_FOUND", "The requested invoice was not found.");
    }
    const linked = await Invoice.updateOne(
      {
        _id: invoice._id,
        customerId: invoice.customerId,
        storedFileKey: invoice.storedFileKey,
        orderId: invoice.orderId,
      },
      { $addToSet: { aiWorkflowIds: workflow._id } },
    );
    if (linked.matchedCount !== 1) {
      throw httpError(404, "INVOICE_NOT_FOUND", "The requested invoice was not found.");
    }
    await recordExtractionAudit(
      request,
      invoice._id,
      "INVOICE_EXTRACTION_STARTED",
      {
        workflowId: workflow._id.toString(),
        promptVersion: invoiceExtractionPromptVersion,
        inputByteCount: Buffer.byteLength(JSON.stringify(input), "utf8"),
      },
    );
  };

  const onWorkflowFailure = async (workflow, error) => {
    await Invoice.updateOne(
      { _id: invoice._id },
      { $addToSet: { aiWorkflowIds: workflow._id } },
    );
    await recordExtractionAudit(
      request,
      invoice._id,
      "INVOICE_EXTRACTION_FAILED",
      {
        workflowId: workflow._id.toString(),
        errorCategory: error.code || "AI_WORKFLOW_FAILED",
      },
    );
  };

  let completedWorkflowId;
  try {
    const result = await aiGateway.runStructuredTask({
      workflowType: "INVOICE_EXTRACTION",
      entityType: "INVOICE",
      entityId: invoice._id,
      input,
      request,
      promptVersion: invoiceExtractionPromptVersion,
      promptBuilder: buildInvoiceExtractionPrompt,
      outputSchema: invoiceExtractionOutputSchema,
      normalizeOutput: (output) => normalizeExtraction(output, normalizationContext),
      compareResults: (primary, verification) =>
        JSON.stringify(comparableExtraction(primary)) ===
        JSON.stringify(comparableExtraction(verification)),
      evaluateVerification: evaluateExtraction,
      onWorkflowCreated,
      onWorkflowFailure,
    });
    completedWorkflowId = result.workflowId.toString();

    const currentInvoice = await findAuthorizedInvoiceDocument(invoice._id, user);
    if (!currentInvoice) {
      throw httpError(404, "INVOICE_NOT_FOUND", "The requested invoice was not found.");
    }
    const nextValidationStatus = validationStatus(result.result, result.status);
    const updatedInvoice = await Invoice.findOneAndUpdate(
      {
        _id: invoice._id,
        customerId: invoice.customerId,
        storedFileKey: invoice.storedFileKey,
        orderId: invoice.orderId,
      },
      {
        $set: {
          extractedData: result.result,
          missingFields: result.result.missingFields,
          contradictions: [
            ...result.result.contradictions,
            ...result.result.orderDiscrepancies,
            ...result.result.consistencyIssues,
          ],
          validationStatus: nextValidationStatus,
          extractionFingerprint: fingerprint,
        },
        $addToSet: { aiWorkflowIds: result.workflowId },
      },
      { new: true, runValidators: true },
    );
    if (!updatedInvoice) {
      throw httpError(404, "INVOICE_NOT_FOUND", "The requested invoice was not found.");
    }

    await recordExtractionAudit(
      request,
      invoice._id,
      result.status === "NEEDS_REVIEW"
        ? "INVOICE_EXTRACTION_NEEDS_REVIEW"
        : "INVOICE_EXTRACTION_COMPLETED",
      {
        workflowId: result.workflowId.toString(),
        status: result.status,
        agreement: result.agreement,
        provider: result.selectedRoute.provider,
        modelIdentifier: result.selectedRoute.modelIdentifier,
        missingFieldCount: result.result.missingFields.length,
        contradictionCount:
          result.result.contradictions.length +
          result.result.orderDiscrepancies.length +
          result.result.consistencyIssues.length,
      },
    );

    return {
      invoice: await getInvoice(updatedInvoice._id, user),
      workflow: {
        id: result.workflowId.toString(),
        promptVersion: invoiceExtractionPromptVersion,
        status: result.status,
        selectedRoute: result.selectedRoute,
        primaryResult: result.result,
        verificationResult: result.verificationResult,
        agreement: result.agreement,
        retryCount: result.retryCount,
        budgetDecision: result.budgetDecision,
        errorCode: result.errorCode,
      },
      reused: false,
    };
  } catch (error) {
    if (!error.workflowId) {
      await recordExtractionAudit(
        request,
        invoice._id,
        "INVOICE_EXTRACTION_FAILED",
        {
          ...(completedWorkflowId ? { workflowId: completedWorkflowId } : {}),
          errorCategory: error.code || "INVOICE_EXTRACTION_FAILED",
        },
      );
    }
    throw error;
  }
}

export async function listInvoiceExtractions(invoiceId, user) {
  const invoice = await findAuthorizedInvoiceDocument(invoiceId, user);
  if (!invoice) {
    throw httpError(404, "INVOICE_NOT_FOUND", "The requested invoice was not found.");
  }
  const workflows = await AIWorkflow.find({
    _id: { $in: invoice.aiWorkflowIds },
    workflowType: "INVOICE_EXTRACTION",
    entityType: "INVOICE",
    entityId: invoice._id,
  })
    .select(
      "promptVersion status selectedRoute primaryResult verificationResult agreement retryCount budgetDecision errorCode createdAt",
    )
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();
  return workflows.map(workflowDto);
}
