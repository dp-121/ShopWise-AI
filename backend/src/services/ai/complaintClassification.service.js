import AIWorkflow from "../../models/AIWorkflow.js";
import Complaint from "../../models/Complaint.js";
import Order from "../../models/Order.js";
import { appendAuditEvent } from "../audit.service.js";
import { httpError } from "../../utils/httpError.js";
import { aiGateway } from "./aiGateway.service.js";
import {
  buildComplaintClassificationPrompt,
  complaintClassificationPromptVersion,
} from "../../prompts/complaintClassification.prompt.js";
import { complaintClassificationOutputSchema } from "./structuredOutput.service.js";

const MIN_CLASSIFICATION_CONFIDENCE = 0.75;

function complaintScope(user) {
  return user.role === "SUPPORT_AGENT"
    ? { assigneeId: user._id }
    : {};
}

function classificationAuditRequest(request) {
  return {
    requestId: request.requestId,
    user: request.user,
    ip: request.ip,
    get: (name) => request.get?.(name) || "",
  };
}

async function recordClassificationAudit(request, complaintId, action, metadata) {
  await appendAuditEvent({
    request: classificationAuditRequest(request),
    action,
    entityType: "COMPLAINT",
    entityId: complaintId,
    outcome:
      action === "COMPLAINT_CLASSIFICATION_STARTED" ||
      action === "COMPLAINT_CLASSIFICATION_COMPLETED"
        ? "SUCCESS"
        : "FAILURE",
    metadata,
  });
}

function toOrderFacts(order) {
  return {
    status: order.status,
    paymentStatus: order.paymentStatus,
    orderDate: order.createdAt.toISOString(),
    items: order.items.slice(0, 20).map((item) => ({
      productName: item.nameSnapshot,
      quantity: item.quantity,
    })),
    itemsTruncated: order.items.length > 20,
    totalMinorUnits: order.totalMinorUnits,
    currency: order.currency,
  };
}

function normalizeClassification(result, input) {
  if (input.order === null && !result.missingFields.includes("orderId")) {
    return {
      ...result,
      missingFields: [...result.missingFields, "orderId"],
    };
  }
  return result;
}

function evaluateClassification({
  primaryResult,
  verificationResult,
  agreement,
  hasVerifier,
  status,
  errorCode,
}) {
  if (!hasVerifier) {
    const needsReview = classificationNeedsReview(primaryResult);
    return {
      status: needsReview ? "NEEDS_REVIEW" : "SUCCEEDED",
      agreement: "NOT_REQUIRED",
      errorCode,
    };
  }

  if (agreement === "DISAGREEMENT") {
    return { status: "NEEDS_REVIEW", agreement, errorCode };
  }
  if (status === "NEEDS_REVIEW" || agreement === "NEEDS_REVIEW") {
    return { status: "NEEDS_REVIEW", agreement: "NEEDS_REVIEW", errorCode };
  }

  const needsReview =
    classificationNeedsReview(primaryResult) ||
    classificationNeedsReview(verificationResult);
  return {
    status: needsReview ? "NEEDS_REVIEW" : "SUCCEEDED",
    agreement: "AGREED",
    errorCode,
  };
}

function classificationNeedsReview(result) {
  return (
    !result ||
    result.requiresHumanReview ||
    result.confidence < MIN_CLASSIFICATION_CONFIDENCE ||
    result.severity === "HIGH" ||
    result.severity === "CRITICAL"
  );
}

function comparableClassification(result) {
  return {
    category: result.category,
    severity: result.severity,
    missingFields: [...result.missingFields].sort(),
    evidence: [...result.evidence].sort(),
  };
}

export async function classifyComplaint(request, complaintId) {
  if (!["ADMIN", "SUPPORT_AGENT"].includes(request.user.role)) {
    await recordClassificationAudit(request, complaintId, "COMPLAINT_CLASSIFICATION_FAILED", {
      errorCategory: "FORBIDDEN",
    });
    throw httpError(403, "FORBIDDEN", "You are not authorized to perform this action.");
  }

  const filter = { _id: complaintId, ...complaintScope(request.user) };
  const complaint = await Complaint.findOne(filter).lean();
  if (!complaint) {
    await recordClassificationAudit(request, complaintId, "COMPLAINT_CLASSIFICATION_FAILED", {
      errorCategory: "COMPLAINT_NOT_FOUND_OR_FORBIDDEN",
    });
    throw httpError(404, "COMPLAINT_NOT_FOUND", "The requested complaint was not found.");
  }

  let order = null;
  if (complaint.orderId) {
    order = await Order.findById(complaint.orderId)
      .select("customerId status paymentStatus createdAt items.nameSnapshot items.quantity totalMinorUnits currency")
      .lean();
    if (!order) {
      await recordClassificationAudit(request, complaint._id, "COMPLAINT_CLASSIFICATION_FAILED", {
        errorCategory: "ORDER_NOT_FOUND",
      });
      throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
    }
    if (order.customerId.toString() !== complaint.customerId.toString()) {
      await recordClassificationAudit(request, complaint._id, "COMPLAINT_CLASSIFICATION_FAILED", {
        errorCategory: "ORDER_OWNERSHIP_MISMATCH",
      });
      throw httpError(403, "FORBIDDEN", "You are not authorized to access this order.");
    }
  }

  const input = {
    complaint: {
      title: complaint.title,
      description: complaint.description,
    },
    order: order ? toOrderFacts(order) : null,
  };
  const onWorkflowCreated = async (workflow) => {
    const linked = await Complaint.updateOne(filter, {
      $addToSet: { aiWorkflowIds: workflow._id },
    });
    if (linked.matchedCount !== 1) {
      throw httpError(404, "COMPLAINT_NOT_FOUND", "The requested complaint was not found.");
    }
    await recordClassificationAudit(
      request,
      complaint._id,
      "COMPLAINT_CLASSIFICATION_STARTED",
      { workflowId: workflow._id.toString() },
    );
  };
  const onWorkflowFailure = async (workflow, error) => {
    await Complaint.updateOne(
      { _id: complaint._id },
      { $addToSet: { aiWorkflowIds: workflow._id } },
    );
    await recordClassificationAudit(
      request,
      complaint._id,
      "COMPLAINT_CLASSIFICATION_FAILED",
      {
        workflowId: workflow._id.toString(),
        errorCategory: error.code || "AI_WORKFLOW_FAILED",
      },
    );
  };

  let completedWorkflowId;
  try {
    const result = await aiGateway.runStructuredTask({
      workflowType: "COMPLAINT_CLASSIFICATION",
      entityType: "COMPLAINT",
      entityId: complaint._id,
      input,
      request,
      promptVersion: complaintClassificationPromptVersion,
      promptBuilder: buildComplaintClassificationPrompt,
      outputSchema: complaintClassificationOutputSchema,
      normalizeOutput: normalizeClassification,
      evaluateVerification: evaluateClassification,
      onWorkflowCreated,
      onWorkflowFailure,
      compareResults: (primary, verification) =>
        JSON.stringify(comparableClassification(primary)) ===
        JSON.stringify(comparableClassification(verification)),
    });
    completedWorkflowId = result.workflowId.toString();

    const update = {
      $addToSet: { aiWorkflowIds: result.workflowId },
    };
    if (result.status === "SUCCEEDED") {
      update.$set = {
        category: result.result.category,
        severity: result.result.severity,
        missingFields: result.result.missingFields,
      };
    }
    const updatedComplaint = await Complaint.findOneAndUpdate(filter, update, {
      new: true,
    });
    if (!updatedComplaint) {
      throw httpError(404, "COMPLAINT_NOT_FOUND", "The requested complaint was not found.");
    }

    const action =
      result.status === "SUCCEEDED"
        ? "COMPLAINT_CLASSIFICATION_COMPLETED"
        : "COMPLAINT_CLASSIFICATION_NEEDS_REVIEW";
    await recordClassificationAudit(request, complaint._id, action, {
      workflowId: result.workflowId.toString(),
      status: result.status,
      agreement: result.agreement,
      provider: result.selectedRoute.provider,
      modelIdentifier: result.selectedRoute.modelIdentifier,
    });

    return result;
  } catch (error) {
    if (!error.workflowId) {
      const metadata = {
        errorCategory: error.code || "AI_WORKFLOW_FAILED",
      };
      if (completedWorkflowId) {
        metadata.workflowId = completedWorkflowId;
      }
      await recordClassificationAudit(request, complaint._id, "COMPLAINT_CLASSIFICATION_FAILED", {
        ...metadata,
      });
    }
    throw error;
  }
}

export async function listComplaintClassifications(complaint) {
  if (complaint.aiWorkflowIds.length === 0) {
    return [];
  }
  const workflows = await AIWorkflow.find({
    _id: { $in: complaint.aiWorkflowIds },
    entityType: "COMPLAINT",
    entityId: complaint._id,
  })
    .select(
      "workflowType promptVersion status selectedRoute primaryResult verificationResult agreement retryCount budgetDecision errorCode createdAt",
    )
    .sort({ createdAt: -1 })
    .limit(10)
    .lean();

  return workflows.map((workflow) => ({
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
  }));
}
