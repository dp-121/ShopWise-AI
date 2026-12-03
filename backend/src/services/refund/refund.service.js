import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import {
  REFUND_REASON_CODES,
} from "../../constants/businessEnums.js";
import AuditLog from "../../models/AuditLog.js";
import Order from "../../models/Order.js";
import Refund from "../../models/Refund.js";
import RefundRequest from "../../models/RefundRequest.js";
import User from "../../models/User.js";
import { appendAuditEvent } from "../audit.service.js";
import { httpError } from "../../utils/httpError.js";
import { supportsMongoTransactions, withMongoTransaction } from "../../utils/mongoTransactions.js";

const POLICY_VERSION = "refund-eligibility.v1";
const ACTIVE_STATUSES = ["PENDING", "NEEDS_REVIEW", "APPROVED", "PROCESSING"];
const MAX_SAFE_MINOR_UNITS = Number.MAX_SAFE_INTEGER;

function requestNumber() {
  return `RR-${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`;
}

function refundNumber() {
  return `RF-${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`;
}

function idString(value) {
  return value?.toString() || null;
}

function sessionQuery(query, session) {
  return session ? query.session(session) : query;
}

function sessionAggregate(aggregate, session) {
  return session ? aggregate.session(session) : aggregate;
}

function duplicateKey(error) {
  return error?.code === 11000;
}

function sameRequest(existing, input, order) {
  return (
    idString(existing.orderId) === idString(order._id) &&
    idString(existing.requestedBy) === idString(input.requestedBy) &&
    existing.requestedMinorUnits === input.requestedMinorUnits &&
    existing.reason === input.reason
  );
}

function responseDecision(decision) {
  return {
    eligible: decision.eligible,
    decision: decision.decision,
    reasonCodes: [...decision.reasonCodes],
    approvedAmountMinor: decision.approvedAmountMinor,
    remainingRefundableMinor: decision.remainingRefundableMinor,
    requiresHumanReview: decision.requiresHumanReview,
    policyVersion: decision.policyVersion,
    evaluatedAt: decision.evaluatedAt,
  };
}

export function toRefundDto(refund) {
  if (!refund) return null;
  return {
    id: idString(refund._id),
    refundNumber: refund.refundNumber,
    refundRequestId: idString(refund.refundRequestId),
    orderId: idString(refund.orderId),
    customerId: idString(refund.customerId),
    amountMinorUnits: refund.amountMinorUnits,
    currency: refund.currency,
    status: refund.status,
    simulated: true,
    simulatedProviderReference: refund.simulatedProviderReference,
    executedBy: idString(refund.executedBy),
    executedAt: refund.executedAt,
    createdAt: refund.createdAt,
  };
}

export function toRefundRequestDto(refundRequest, refund = null) {
  return {
    id: idString(refundRequest._id),
    requestNumber: refundRequest.requestNumber,
    orderId: idString(refundRequest.orderId),
    customerId: idString(refundRequest.customerId),
    requestedBy: idString(refundRequest.requestedBy),
    requestedByRole: refundRequest.requestedByRole,
    reason: refundRequest.reason,
    requestedMinorUnits: refundRequest.requestedMinorUnits,
    approvedAmountMinor: refundRequest.approvedAmountMinor,
    eligibleMinorUnits: refundRequest.eligibleMinorUnits,
    paidMinorUnits: refundRequest.paidMinorUnits,
    alreadyRefundedMinorUnits: refundRequest.alreadyRefundedMinorUnits,
    currency: refundRequest.currency,
    orderStatusAtEvaluation: refundRequest.orderStatusAtEvaluation,
    paymentStatusAtEvaluation: refundRequest.paymentStatusAtEvaluation,
    deterministicDecision: responseDecision(refundRequest.deterministicDecision),
    status: refundRequest.status,
    reviewStatus: refundRequest.reviewStatus,
    reviewedBy: idString(refundRequest.reviewedBy),
    reviewedAt: refundRequest.reviewedAt,
    reviewReasonCode: refundRequest.reviewReasonCode,
    executionStatus: refundRequest.executionStatus,
    completedRefundId: idString(refundRequest.completedRefundId),
    evaluatedAt: refundRequest.evaluatedAt,
    approvedAt: refundRequest.approvedAt,
    executedAt: refundRequest.executedAt,
    createdAt: refundRequest.createdAt,
    updatedAt: refundRequest.updatedAt,
    refund: toRefundDto(refund),
  };
}

function auditSummary(value) {
  return {
    status: value.status,
    reviewStatus: value.reviewStatus,
    executionStatus: value.executionStatus,
    requestedMinorUnits: value.requestedMinorUnits,
    approvedAmountMinor: value.approvedAmountMinor,
    currency: value.currency,
  };
}

async function auditDenied(request, { entityId = null, reasonCode }) {
  await appendAuditEvent({
    request,
    action: "REFUND_OPERATION_DENIED",
    entityType: "REFUND_REQUEST",
    entityId,
    outcome: "FAILURE",
    metadata: { reasonCode },
  });
}

async function deny(request, status, code, message, entityId = null) {
  await auditDenied(request, { entityId, reasonCode: code });
  throw httpError(status, code, message);
}

function assertRole(request, allowedRoles, entityId = null) {
  if (!request.user || !allowedRoles.includes(request.user.role)) {
    return deny(
      request,
      request.user ? 403 : 401,
      request.user ? "FORBIDDEN" : "AUTHENTICATION_REQUIRED",
      request.user
        ? "You are not authorized to perform this refund operation."
        : "Authentication is required.",
      entityId,
    );
  }
}

async function findOrderForActor(request, orderId) {
  const filter = { _id: orderId };
  if (request.user.role === "CUSTOMER") filter.customerId = request.user._id;
  if (request.user.role === "SUPPORT_AGENT") {
    filter.supportAssigneeId = request.user._id;
  }
  const order = await Order.findOne(filter);
  if (!order) {
    await deny(
      request,
      404,
      "ORDER_NOT_FOUND",
      "The requested order was not found.",
      orderId,
    );
  }
  return order;
}

async function completedRefundTotal(orderId, session = null) {
  const totals = await sessionAggregate(
    Refund.aggregate([
      { $match: { orderId: new mongoose.Types.ObjectId(orderId), status: "COMPLETED" } },
      { $group: { _id: null, total: { $sum: "$amountMinorUnits" } } },
    ]),
    session,
  );
  return totals[0]?.total || 0;
}

function evaluateOrder(order, requestedMinorUnits, completedMinorUnits, hasOtherActiveRequest, evaluatedAt = new Date()) {
  const reasonCodes = [];
  const paid = order.paidMinorUnits;
  const refunded = order.refundedMinorUnits;
  const amountShapeValid =
    Number.isSafeInteger(order.totalMinorUnits) &&
    Number.isSafeInteger(paid) &&
    Number.isSafeInteger(refunded) &&
    order.totalMinorUnits >= 0 &&
    paid >= 0 &&
    refunded >= 0 &&
    paid <= order.totalMinorUnits &&
    refunded <= paid;
  const remaining = amountShapeValid ? paid - refunded : 0;

  if (
    order.paymentStatus === "UNPAID" ||
    (order.paymentStatus === "PAID" && paid === 0)
  ) {
    reasonCodes.push("ORDER_UNPAID");
  }

  const paymentStateConsistent =
    (order.paymentStatus === "UNPAID" && paid === 0 && refunded === 0) ||
    (order.paymentStatus === "PAID" && paid > 0 && refunded === 0) ||
    (order.paymentStatus === "PARTIALLY_REFUNDED" &&
      paid > 0 &&
      refunded > 0 &&
      refunded < paid) ||
    (order.paymentStatus === "REFUNDED" && paid > 0 && refunded === paid);

  if (!amountShapeValid || !paymentStateConsistent) {
    reasonCodes.push("PAYMENT_STATE_INCONSISTENT");
  }
  if (
    !Number.isSafeInteger(completedMinorUnits) ||
    completedMinorUnits !== refunded
  ) {
    reasonCodes.push("REFUND_TOTAL_INCONSISTENT");
  }
  if (remaining === 0 && !reasonCodes.includes("PAYMENT_STATE_INCONSISTENT")) {
    reasonCodes.push("NO_REMAINING_BALANCE");
  }
  if (
    !Number.isSafeInteger(requestedMinorUnits) ||
    requestedMinorUnits <= 0 ||
    requestedMinorUnits > remaining
  ) {
    reasonCodes.push("AMOUNT_EXCEEDS_REMAINING");
  }
  if (hasOtherActiveRequest) {
    reasonCodes.push("ACTIVE_REFUND_REQUEST_EXISTS");
  }

  // The approved documents do not define allowed fulfillment states or a refund window.
  reasonCodes.push("ORDER_STATUS_REQUIRES_REVIEW");
  reasonCodes.push("REFUND_WINDOW_POLICY_UNCONFIGURED");

  const blockingCodes = new Set([
    "ORDER_UNPAID",
    "PAYMENT_STATE_INCONSISTENT",
    "REFUND_TOTAL_INCONSISTENT",
    "NO_REMAINING_BALANCE",
    "AMOUNT_EXCEEDS_REMAINING",
    "ACTIVE_REFUND_REQUEST_EXISTS",
  ]);
  const uniqueReasonCodes = [...new Set(reasonCodes)];
  const eligible = !uniqueReasonCodes.some((code) => blockingCodes.has(code));
  const requiresHumanReview =
    eligible ||
    uniqueReasonCodes.includes("PAYMENT_STATE_INCONSISTENT") ||
    uniqueReasonCodes.includes("REFUND_TOTAL_INCONSISTENT");

  return {
    eligible,
    decision: eligible
      ? "NEEDS_REVIEW"
      : requiresHumanReview
        ? "NEEDS_REVIEW"
        : "INELIGIBLE",
    reasonCodes: uniqueReasonCodes,
    approvedAmountMinor: eligible ? requestedMinorUnits : 0,
    remainingRefundableMinor: remaining,
    requiresHumanReview,
    policyVersion: POLICY_VERSION,
    evaluatedAt,
  };
}

async function buildDecision(order, requestedMinorUnits, refundRequestId = null, session = null) {
  const [completedMinorUnits, activeRequest] = await Promise.all([
    completedRefundTotal(order._id, session),
    sessionQuery(
      RefundRequest.findOne({
        orderId: order._id,
        status: { $in: ACTIVE_STATUSES },
        ...(refundRequestId ? { _id: { $ne: refundRequestId } } : {}),
      }).select("_id"),
      session,
    ),
  ]);
  return evaluateOrder(
    order,
    requestedMinorUnits,
    completedMinorUnits,
    Boolean(activeRequest),
  );
}

function requestStatusFor(decision) {
  if (decision.eligible) return "NEEDS_REVIEW";
  if (decision.reasonCodes.includes("PAYMENT_STATE_INCONSISTENT") ||
      decision.reasonCodes.includes("REFUND_TOTAL_INCONSISTENT")) {
    return "NEEDS_REVIEW";
  }
  return "REJECTED";
}

function decisionFields(decision, order) {
  return {
    eligibleMinorUnits: decision.remainingRefundableMinor,
    paidMinorUnits: order.paidMinorUnits,
    alreadyRefundedMinorUnits: order.refundedMinorUnits,
    approvedAmountMinor: decision.approvedAmountMinor,
    orderStatusAtEvaluation: order.status,
    paymentStatusAtEvaluation: order.paymentStatus,
    deterministicDecision: decision,
    evaluatedAt: decision.evaluatedAt,
  };
}

function requestAuditMetadata(refundRequest) {
  return {
    status: refundRequest.status,
    decision: refundRequest.deterministicDecision.decision,
    reasonCode: refundRequest.deterministicDecision.reasonCodes.join(","),
    requestedMinorUnits: refundRequest.requestedMinorUnits,
    approvedAmountMinor: refundRequest.approvedAmountMinor,
    currency: refundRequest.currency,
  };
}

async function scopedRefundRequest(request, id) {
  if (!mongoose.isValidObjectId(id)) {
    throw httpError(400, "INVALID_IDENTIFIER", "The refund request identifier is invalid.");
  }
  const refundRequest = await RefundRequest.findById(id);
  if (!refundRequest) {
    throw httpError(404, "REFUND_REQUEST_NOT_FOUND", "The requested refund was not found.");
  }
  if (request.user.role === "ADMIN") return refundRequest;
  if (
    request.user.role === "CUSTOMER" &&
    idString(refundRequest.customerId) === idString(request.user._id)
  ) {
    return refundRequest;
  }
  if (request.user.role === "SUPPORT_AGENT") {
    const assigned = await Order.exists({
      _id: refundRequest.orderId,
      supportAssigneeId: request.user._id,
    });
    if (assigned) return refundRequest;
  }
  await deny(
    request,
    404,
    "REFUND_REQUEST_NOT_FOUND",
    "The requested refund was not found.",
    refundRequest._id,
  );
}

export async function createRefundRequest(request, input) {
  await assertRole(request, ["ADMIN", "SUPPORT_AGENT", "CUSTOMER"]);
  const order = await findOrderForActor(request, input.orderId);
  const customerId = order.customerId;
  const existingByKey = await RefundRequest.findOne({
    customerId,
    requestIdempotencyKey: input.idempotencyKey,
  });
  if (existingByKey) {
    if (sameRequest(existingByKey, { ...input, requestedBy: request.user._id }, order)) {
      return { refundRequest: toRefundRequestDto(existingByKey), reused: true };
    }
    await auditDenied(request, {
      entityId: existingByKey._id,
      reasonCode: "IDEMPOTENCY_KEY_REUSED",
    });
    throw httpError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "The idempotency key was already used for a different refund request.",
    );
  }

  const currentActive = await RefundRequest.findOne({
    orderId: order._id,
    status: { $in: ACTIVE_STATUSES },
  });
  if (currentActive) {
    await auditDenied(request, {
      entityId: currentActive._id,
      reasonCode: "ACTIVE_REFUND_REQUEST_EXISTS",
    });
    throw httpError(
      409,
      "ACTIVE_REFUND_EXISTS",
      "An active refund request already exists for this order.",
    );
  }

  const decision = await buildDecision(order, input.requestedMinorUnits);
  const status = requestStatusFor(decision);
  const createdAt = new Date();
  const record = {
    requestNumber: requestNumber(),
    orderId: order._id,
    customerId,
    requestedBy: request.user._id,
    requestedByRole: request.user.role,
    reason: input.reason,
    requestedMinorUnits: input.requestedMinorUnits,
    ...decisionFields(decision, order),
    currency: order.currency,
    status,
    reviewStatus: status === "NEEDS_REVIEW" ? "PENDING" : "NOT_REQUIRED",
    executionStatus: "NOT_STARTED",
    requestIdempotencyKey: input.idempotencyKey,
    activeRefundOrderId: status === "NEEDS_REVIEW" ? order._id : null,
    evaluatedAt: decision.evaluatedAt,
    createdAt,
  };

  try {
    const refundRequest = await withMongoTransaction(async (session) => {
      const [created] = await RefundRequest.create(
        [record],
        session ? { session } : {},
      );
      await appendAuditEvent({
        request,
        action: "REFUND_REQUEST_CREATED",
        entityType: "REFUND_REQUEST",
        entityId: created._id,
        outcome: "SUCCESS",
        afterSummary: auditSummary(created),
        metadata: requestAuditMetadata(created),
        session,
      });
      return created;
    });
    return { refundRequest: toRefundRequestDto(refundRequest), reused: false };
  } catch (error) {
    if (!duplicateKey(error)) throw error;
    const duplicate = await RefundRequest.findOne({
      customerId,
      requestIdempotencyKey: input.idempotencyKey,
    });
    if (
      duplicate &&
      sameRequest(duplicate, { ...input, requestedBy: request.user._id }, order)
    ) {
      return { refundRequest: toRefundRequestDto(duplicate), reused: true };
    }
    throw httpError(
      409,
      "ACTIVE_REFUND_EXISTS",
      "An active refund request already exists for this order.",
    );
  }
}

export async function evaluateRefundRequest(request, id) {
  const refundRequest = await scopedRefundRequest(request, id);
  if (["COMPLETED", "REJECTED", "FAILED"].includes(refundRequest.status)) {
    return toRefundRequestDto(
      refundRequest,
      await Refund.findOne({ refundRequestId: refundRequest._id }),
    );
  }

  const order = await Order.findById(refundRequest.orderId);
  if (!order) {
    throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
  }
  const decision = await buildDecision(
    order,
    refundRequest.requestedMinorUnits,
    refundRequest._id,
  );
  const status = requestStatusFor(decision);
  const updated = await RefundRequest.findOneAndUpdate(
    {
      _id: refundRequest._id,
      status: { $in: ["PENDING", "NEEDS_REVIEW"] },
      activeRefundOrderId: order._id,
    },
    {
      $set: {
        ...decisionFields(decision, order),
        status,
        reviewStatus: status === "NEEDS_REVIEW" ? "PENDING" : "NOT_REQUIRED",
        activeRefundOrderId: status === "NEEDS_REVIEW" ? order._id : null,
      },
    },
    { new: true, runValidators: true },
  );
  if (!updated) {
    throw httpError(409, "REFUND_STATE_CONFLICT", "The refund request changed before it could be evaluated.");
  }
  await appendAuditEvent({
    request,
    action: "REFUND_ELIGIBILITY_EVALUATED",
    entityType: "REFUND_REQUEST",
    entityId: updated._id,
    outcome: decision.eligible ? "SUCCESS" : "FAILURE",
    beforeSummary: auditSummary(refundRequest),
    afterSummary: auditSummary(updated),
    metadata: requestAuditMetadata(updated),
  });
  return toRefundRequestDto(updated);
}

export async function listRefundRequests(query, request) {
  const { user } = request;
  await assertRole(request, [
    "ADMIN",
    "SUPPORT_AGENT",
    "CUSTOMER",
  ]);
  const filter = {};
  let assignedOrderIds = null;
  if (user.role === "CUSTOMER") filter.customerId = user._id;
  if (user.role === "SUPPORT_AGENT") {
    const assignedOrders = await Order.find({ supportAssigneeId: user._id }).select("_id");
    assignedOrderIds = assignedOrders.map((order) => order._id);
    filter.orderId = { $in: assignedOrderIds };
  }
  if (query.status) filter.status = query.status;
  if (query.orderId) {
    if (
      assignedOrderIds &&
      !assignedOrderIds.some(
        (assignedId) => idString(assignedId) === query.orderId.toLowerCase(),
      )
    ) {
      filter.orderId = { $in: [] };
    } else {
      filter.orderId = query.orderId;
    }
  }

  const skip = (query.page - 1) * query.limit;
  const sort = { [query.sortBy]: query.sortOrder === "asc" ? 1 : -1 };
  const [requests, total] = await Promise.all([
    RefundRequest.find(filter).sort(sort).skip(skip).limit(query.limit).lean(),
    RefundRequest.countDocuments(filter),
  ]);
  const refunds = await Refund.find({
    refundRequestId: { $in: requests.map((item) => item._id) },
  }).lean();
  const refundByRequestId = new Map(
    refunds.map((refund) => [idString(refund.refundRequestId), refund]),
  );
  return {
    items: requests.map((item) =>
      toRefundRequestDto(item, refundByRequestId.get(idString(item._id))),
    ),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

export async function getRefundRequest(request, id) {
  const refundRequest = await scopedRefundRequest(request, id);
  const refund = await Refund.findOne({ refundRequestId: refundRequest._id });
  return toRefundRequestDto(refundRequest, refund);
}

function amountPaymentStatus(order, amountMinorUnits) {
  const refundedAfter = order.refundedMinorUnits + amountMinorUnits;
  return refundedAfter === order.paidMinorUnits ? "REFUNDED" : "PARTIALLY_REFUNDED";
}

async function loadRefundExecutionState(session, id) {
  const refundRequest = await sessionQuery(RefundRequest.findById(id), session);
  if (!refundRequest) {
    throw httpError(404, "REFUND_REQUEST_NOT_FOUND", "The requested refund was not found.");
  }
  const order = await sessionQuery(Order.findById(refundRequest.orderId), session);
  if (!order) {
    throw httpError(404, "ORDER_NOT_FOUND", "The requested order was not found.");
  }
  return { refundRequest, order };
}

async function recordBlockedExecution(request, refundRequest, order, decision) {
  const nextStatus = requestStatusFor(decision);
  const updated = await RefundRequest.findOneAndUpdate(
    {
      _id: refundRequest._id,
      status: { $in: ["NEEDS_REVIEW", "APPROVED"] },
      activeRefundOrderId: order._id,
    },
    {
      $set: {
        ...decisionFields(decision, order),
        status: nextStatus,
        activeRefundOrderId: nextStatus === "NEEDS_REVIEW" ? order._id : null,
      },
    },
    { new: true, runValidators: true },
  );
  await appendAuditEvent({
    request,
    action: "REFUND_EXECUTION_BLOCKED",
    entityType: "REFUND_REQUEST",
    entityId: refundRequest._id,
    outcome: "FAILURE",
    beforeSummary: auditSummary(refundRequest),
    afterSummary: updated ? auditSummary(updated) : null,
    metadata: requestAuditMetadata(updated || refundRequest),
  });
  throw httpError(
    409,
    "REFUND_NO_LONGER_ELIGIBLE",
    "Current order and refund data do not permit this refund to execute.",
  );
}

async function executeInTransaction(request, id, input, session, attemptId) {
  const reviewer = await sessionQuery(User.findById(request.user._id), session);
  if (!reviewer || !reviewer.isActive || reviewer.role !== "ADMIN") {
    throw httpError(403, "FORBIDDEN", "Only an active administrator may execute a refund.");
  }

  const { refundRequest, order } = await loadRefundExecutionState(session, id);
  if (refundRequest.status === "COMPLETED") {
    const refund = await sessionQuery(
      Refund.findOne({ refundRequestId: refundRequest._id }),
      session,
    );
    if (
      input.expectedStatus === "NEEDS_REVIEW" &&
      refundRequest.idempotencyKey === input.idempotencyKey &&
      refund
    ) {
      return { refundRequest, refund, reused: true };
    }
    throw httpError(409, "IDEMPOTENCY_KEY_REUSED", "The refund request was already executed with a different key.");
  }
  if (refundRequest.idempotencyKey && refundRequest.idempotencyKey !== input.idempotencyKey) {
    throw httpError(409, "IDEMPOTENCY_KEY_REUSED", "The refund request is bound to a different execution key.");
  }
  if (
    refundRequest.status !== "NEEDS_REVIEW" ||
    input.expectedStatus !== refundRequest.status ||
    !refundRequest.deterministicDecision.eligible
  ) {
    throw httpError(409, "REFUND_STATE_CONFLICT", "The refund request is not awaiting eligible human review.");
  }

  const decision = await buildDecision(
    order,
    refundRequest.requestedMinorUnits,
    refundRequest._id,
    session,
  );
  if (!decision.eligible || decision.approvedAmountMinor <= 0) {
    if (session) {
      const nextStatus = requestStatusFor(decision);
      await RefundRequest.updateOne(
        { _id: refundRequest._id, status: "NEEDS_REVIEW" },
        {
          $set: {
            ...decisionFields(decision, order),
            status: nextStatus,
            activeRefundOrderId: nextStatus === "NEEDS_REVIEW" ? order._id : null,
          },
        },
        { session },
      );
      return { blocked: true, refundRequest, order, decision };
    }
    return recordBlockedExecution(request, refundRequest, order, decision);
  }

  const amountMinorUnits = decision.approvedAmountMinor;
  const nextRefunded = order.refundedMinorUnits + amountMinorUnits;
  if (!Number.isSafeInteger(nextRefunded) || nextRefunded > order.paidMinorUnits || nextRefunded > MAX_SAFE_MINOR_UNITS) {
    throw httpError(409, "REFUND_AMOUNT_OUT_OF_RANGE", "The refundable balance changed and requires review.");
  }
  const now = new Date();
  const paymentStatus = amountPaymentStatus(order, amountMinorUnits);
  const claimed = await RefundRequest.findOneAndUpdate(
    {
      _id: refundRequest._id,
      status: "NEEDS_REVIEW",
      activeRefundOrderId: order._id,
      $or: [
        { idempotencyKey: null },
        { idempotencyKey: { $exists: false } },
        { idempotencyKey: input.idempotencyKey },
      ],
    },
    {
      $set: {
        status: "PROCESSING",
        reviewStatus: "APPROVED",
        reviewedBy: reviewer._id,
        reviewedAt: now,
        approvedAt: now,
        executionStatus: "PROCESSING",
        idempotencyKey: input.idempotencyKey,
        executionAttemptId: attemptId,
        ...decisionFields(decision, order),
      },
    },
    { new: true, runValidators: true, ...(session ? { session } : {}) },
  );
  if (!claimed) {
    throw httpError(409, "REFUND_STATE_CONFLICT", "The refund request changed before execution.");
  }

  await appendAuditEvent({
    request,
    action: "REFUND_APPROVED",
    entityType: "REFUND_REQUEST",
    entityId: refundRequest._id,
    outcome: "SUCCESS",
    beforeSummary: auditSummary(refundRequest),
    afterSummary: auditSummary(claimed),
    metadata: {
      approvedAmountMinor: decision.approvedAmountMinor,
      currency: order.currency,
      policyVersion: decision.policyVersion,
    },
    session,
  });

  const orderUpdate = await Order.updateOne(
    {
      _id: order._id,
      customerId: refundRequest.customerId,
      paymentStatus: { $in: ["PAID", "PARTIALLY_REFUNDED"] },
      paidMinorUnits: order.paidMinorUnits,
      refundedMinorUnits: order.refundedMinorUnits,
    },
    {
      $inc: { refundedMinorUnits: amountMinorUnits },
      $set: { paymentStatus },
    },
    session ? { session } : {},
  );
  if (orderUpdate.modifiedCount !== 1) {
    throw httpError(409, "REFUND_STATE_CONFLICT", "The order payment state changed before execution.");
  }

  const [refund] = await Refund.create(
    [
      {
        refundNumber: refundNumber(),
        refundRequestId: refundRequest._id,
        orderId: order._id,
        customerId: refundRequest.customerId,
        amountMinorUnits,
        currency: order.currency,
        status: "COMPLETED",
        simulatedProviderReference: `SIM-${randomUUID()}`,
        executedBy: reviewer._id,
        idempotencyKey: input.idempotencyKey,
        executedAt: now,
      },
    ],
    session ? { session } : {},
  );

  const completed = await RefundRequest.findOneAndUpdate(
    {
      _id: refundRequest._id,
      status: "PROCESSING",
      idempotencyKey: input.idempotencyKey,
      activeRefundOrderId: order._id,
    },
    {
      $set: {
        status: "COMPLETED",
        executionStatus: "COMPLETED",
        completedRefundId: refund._id,
        executedAt: now,
        activeRefundOrderId: null,
      },
    },
    { new: true, runValidators: true, ...(session ? { session } : {}) },
  );
  if (!completed) {
    throw httpError(503, "REFUND_STATE_CONFLICT", "The refund execution could not be finalized.");
  }

  await appendAuditEvent({
    request,
    action: "REFUND_EXECUTED",
    entityType: "REFUND",
    entityId: refund._id,
    outcome: "SUCCESS",
    beforeSummary: auditSummary(refundRequest),
    afterSummary: {
      status: completed.status,
      amountMinorUnits: refund.amountMinorUnits,
      currency: refund.currency,
      simulated: true,
    },
    metadata: {
      refundRequestId: idString(refundRequest._id),
      refundNumber: refund.refundNumber,
      amountMinorUnits: refund.amountMinorUnits,
      currency: refund.currency,
      simulated: true,
    },
    session,
  });

  return { refundRequest: completed, refund, reused: false };
}

async function rollbackStandaloneExecution(request, snapshot, key, written) {
  const failures = [];
  if (written.refund) {
    try {
      const result = await Refund.deleteOne({
        _id: written.refund._id,
        refundRequestId: snapshot.refundRequest._id,
        idempotencyKey: key,
      });
      if (result.deletedCount !== 1) failures.push("REFUND_RECORD_ROLLBACK_UNCONFIRMED");
    } catch {
      failures.push("REFUND_RECORD_ROLLBACK_ERROR");
    }
  }
  if (written.order) {
    try {
      const result = await Order.updateOne(
        {
          _id: snapshot.order._id,
          refundedMinorUnits: written.nextRefunded,
          paymentStatus: written.nextPaymentStatus,
        },
        {
          $set: {
            refundedMinorUnits: snapshot.order.refundedMinorUnits,
            paymentStatus: snapshot.order.paymentStatus,
          },
        },
      );
      if (result.modifiedCount !== 1) failures.push("ORDER_ROLLBACK_UNCONFIRMED");
    } catch {
      failures.push("ORDER_ROLLBACK_ERROR");
    }
  }
  try {
    const result = await RefundRequest.updateOne(
      {
        _id: snapshot.refundRequest._id,
        status: "PROCESSING",
        idempotencyKey: key,
      },
      {
        $set: {
          status: "NEEDS_REVIEW",
          reviewStatus: "PENDING",
          reviewedBy: null,
          reviewedAt: null,
          approvedAt: null,
          executionStatus: "NOT_STARTED",
        },
      },
    );
    if (result.modifiedCount !== 1) failures.push("REQUEST_ROLLBACK_UNCONFIRMED");
  } catch {
    failures.push("REQUEST_ROLLBACK_ERROR");
  }

  if (failures.length > 0) {
    try {
      await RefundRequest.updateOne(
        { _id: snapshot.refundRequest._id, status: { $ne: "COMPLETED" } },
        {
          $set: {
            status: "FAILED",
            executionStatus: "FAILED",
            activeRefundOrderId: null,
          },
        },
      );
    } catch {
      failures.push("REQUEST_RECOVERY_MARKER_ERROR");
    }
    console.error(
      `[refunds] Execution compensation failed request=${request.requestId || "unknown"} categories=${[...new Set(failures)].join(",")}.`,
    );
    await appendAuditEvent({
      request,
      action: "REFUND_RECOVERY_REQUIRED",
      entityType: "REFUND_REQUEST",
      entityId: snapshot.refundRequest._id,
      outcome: "FAILURE",
      metadata: { reasonCode: "REFUND_RECOVERY_REQUIRED", failureCategories: failures.join(",") },
    });
    throw httpError(
      503,
      "REFUND_RECOVERY_REQUIRED",
      "Refund execution requires manual reconciliation before another attempt.",
    );
  }
}

async function executeOnStandalone(request, id, input) {
  const { refundRequest, order } = await loadRefundExecutionState(null, id);
  if (refundRequest.status === "COMPLETED") {
    const refund = await Refund.findOne({ refundRequestId: refundRequest._id });
    if (
      input.expectedStatus === "NEEDS_REVIEW" &&
      refundRequest.idempotencyKey === input.idempotencyKey &&
      refund
    ) {
      return { refundRequest, refund, reused: true };
    }
    throw httpError(409, "IDEMPOTENCY_KEY_REUSED", "The refund request was already executed with a different key.");
  }
  const decision = await buildDecision(order, refundRequest.requestedMinorUnits, refundRequest._id);
  if (!decision.eligible || decision.approvedAmountMinor <= 0) {
    return recordBlockedExecution(request, refundRequest, order, decision);
  }
  const snapshot = { refundRequest, order };
  const written = { refund: null, order: false };
  const key = input.idempotencyKey;
  const attemptId = randomUUID();

  try {
    const result = await executeInTransaction(request, id, input, null, attemptId);
    written.refund = result.refund;
    written.order = true;
    written.nextRefunded = order.refundedMinorUnits + result.refund.amountMinorUnits;
    written.nextPaymentStatus = amountPaymentStatus(order, result.refund.amountMinorUnits);
    return result;
  } catch (error) {
    const current = await RefundRequest.findById(refundRequest._id);
    if (current?.status === "COMPLETED") {
      throw error;
    }
    if (current?.executionAttemptId !== attemptId) {
      await appendAuditEvent({
        request,
        action: "REFUND_EXECUTION_FAILED",
        entityType: "REFUND_REQUEST",
        entityId: refundRequest._id,
        outcome: "FAILURE",
        metadata: { reasonCode: error.code || error.name || "REFUND_EXECUTION_FAILED" },
      });
      if (error?.statusCode) throw error;
      throw httpError(
        503,
        "REFUND_EXECUTION_FAILED",
        "The simulated refund could not be completed.",
      );
    }
    const currentRefund = await Refund.findOne({
      refundRequestId: refundRequest._id,
      idempotencyKey: key,
    });
    if (currentRefund) {
      written.refund = currentRefund;
      written.order = true;
      written.nextRefunded = order.refundedMinorUnits + currentRefund.amountMinorUnits;
      written.nextPaymentStatus = amountPaymentStatus(order, currentRefund.amountMinorUnits);
    } else {
      const changedOrder = await Order.findOne({
        _id: order._id,
        refundedMinorUnits: { $gt: order.refundedMinorUnits },
      }).select("refundedMinorUnits paymentStatus");
      if (changedOrder) {
        written.order = true;
        written.nextRefunded = changedOrder.refundedMinorUnits;
        written.nextPaymentStatus = changedOrder.paymentStatus;
      }
    }
    if (written.order || written.refund || current.status === "PROCESSING") {
      await rollbackStandaloneExecution(request, snapshot, key, written);
    }
    if (error?.code === "AUDIT_WRITE_FAILED") {
      throw error;
    }
    await appendAuditEvent({
      request,
      action: "REFUND_EXECUTION_FAILED",
      entityType: "REFUND_REQUEST",
      entityId: refundRequest._id,
      outcome: "FAILURE",
      metadata: { reasonCode: error.code || error.name || "REFUND_EXECUTION_FAILED" },
    });
    if (error?.statusCode) throw error;
    console.error(
      `[refunds] Execution failed request=${request.requestId || "unknown"} category=${error?.code || error?.name || "Error"}.`,
    );
    throw httpError(
      503,
      "REFUND_EXECUTION_FAILED",
      "The simulated refund could not be completed.",
    );
  }
}

export async function approveAndExecuteRefund(request, id, input) {
  await assertRole(request, ["ADMIN"], id);
  if (!mongoose.isValidObjectId(id)) {
    throw httpError(400, "INVALID_IDENTIFIER", "The refund request identifier is invalid.");
  }
  const supportsTransactions = await supportsMongoTransactions();
  if (!supportsTransactions) {
    const result = await executeOnStandalone(request, id, input);
    if (result.reused) {
      await appendAuditEvent({
        request,
        action: "REFUND_EXECUTION_REPLAYED",
        entityType: "REFUND_REQUEST",
        entityId: result.refundRequest._id,
        outcome: "SUCCESS",
        metadata: {
          refundNumber: result.refund.refundNumber,
          amountMinorUnits: result.refund.amountMinorUnits,
          currency: result.refund.currency,
          simulated: true,
        },
      });
    }
    return {
      refundRequest: toRefundRequestDto(result.refundRequest, result.refund),
      refund: toRefundDto(result.refund),
      reused: result.reused,
    };
  }

  let result;
  try {
    const attemptId = randomUUID();
    result = await withMongoTransaction((session) =>
      executeInTransaction(request, id, input, session, attemptId),
    );
  } catch (error) {
    if (error?.code !== "AUDIT_WRITE_FAILED") {
      await appendAuditEvent({
        request,
        action: "REFUND_EXECUTION_FAILED",
        entityType: "REFUND_REQUEST",
        entityId: id,
        outcome: "FAILURE",
        metadata: { reasonCode: error?.code || error?.name || "REFUND_EXECUTION_FAILED" },
      });
    }
    if (error?.statusCode) throw error;
    console.error(
      `[refunds] Execution failed request=${request.requestId || "unknown"} category=${error?.code || error?.name || "Error"}.`,
    );
    throw httpError(
      503,
      "REFUND_EXECUTION_FAILED",
      "The simulated refund could not be completed.",
    );
  }
  if (result.blocked) {
    await appendAuditEvent({
      request,
      action: "REFUND_EXECUTION_BLOCKED",
      entityType: "REFUND_REQUEST",
      entityId: result.refundRequest._id,
      outcome: "FAILURE",
      metadata: {
        reasonCode: result.decision.reasonCodes.join(","),
        decision: result.decision.decision,
      },
    });
    throw httpError(
      409,
      "REFUND_NO_LONGER_ELIGIBLE",
      "Current order and refund data do not permit this refund to execute.",
    );
  }
  if (result.reused) {
    await appendAuditEvent({
      request,
      action: "REFUND_EXECUTION_REPLAYED",
      entityType: "REFUND_REQUEST",
      entityId: result.refundRequest._id,
      outcome: "SUCCESS",
      metadata: {
        refundNumber: result.refund.refundNumber,
        amountMinorUnits: result.refund.amountMinorUnits,
        currency: result.refund.currency,
        simulated: true,
      },
    });
  }
  return {
    refundRequest: toRefundRequestDto(result.refundRequest, result.refund),
    refund: toRefundDto(result.refund),
    reused: result.reused,
  };
}

export async function rejectRefundRequest(request, id, input) {
  await assertRole(request, ["ADMIN"], id);
  const reviewer = await User.findById(request.user._id);
  if (!reviewer || !reviewer.isActive || reviewer.role !== "ADMIN") {
    await deny(request, 403, "FORBIDDEN", "Only an active administrator may reject a refund.", id);
  }
  const refundRequest = await RefundRequest.findOneAndUpdate(
    {
      _id: id,
      status: input.expectedStatus,
      activeRefundOrderId: { $ne: null },
      "deterministicDecision.requiresHumanReview": true,
    },
    {
      $set: {
        status: "REJECTED",
        reviewStatus: "REJECTED",
        reviewedBy: reviewer._id,
        reviewedAt: new Date(),
        reviewReasonCode: input.reasonCode,
        activeRefundOrderId: null,
      },
    },
    { new: true, runValidators: true },
  );
  if (!refundRequest) {
    const current = await RefundRequest.findById(id);
    if (!current) {
      throw httpError(404, "REFUND_REQUEST_NOT_FOUND", "The requested refund was not found.");
    }
    throw httpError(409, "REFUND_STATE_CONFLICT", "The refund request is not awaiting human review.");
  }
  await appendAuditEvent({
    request,
    action: "REFUND_REJECTED",
    entityType: "REFUND_REQUEST",
    entityId: refundRequest._id,
    outcome: "SUCCESS",
    beforeSummary: auditSummary({ ...refundRequest.toObject(), status: input.expectedStatus }),
    afterSummary: auditSummary(refundRequest),
    metadata: { reasonCode: input.reasonCode },
  });
  return toRefundRequestDto(refundRequest);
}
