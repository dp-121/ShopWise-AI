import mongoose from "mongoose";
import {
  REFUND_REASON_CODES,
  REFUND_REQUEST_STATUSES,
  REFUND_REVIEW_STATUSES,
  REFUND_EXECUTION_STATUSES,
} from "../constants/businessEnums.js";

const deterministicDecisionSchema = new mongoose.Schema(
  {
    eligible: { type: Boolean, required: true },
    decision: {
      type: String,
      enum: ["ELIGIBLE", "INELIGIBLE", "NEEDS_REVIEW"],
      required: true,
    },
    reasonCodes: {
      type: [{ type: String, enum: REFUND_REASON_CODES }],
      default: [],
    },
    approvedAmountMinor: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      required: true,
    },
    remainingRefundableMinor: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      required: true,
    },
    requiresHumanReview: { type: Boolean, required: true },
    policyVersion: { type: String, required: true, maxlength: 80 },
    evaluatedAt: { type: Date, required: true },
  },
  { _id: false, strict: "throw" },
);

const refundRequestSchema = new mongoose.Schema(
  {
    requestNumber: { type: String, required: true, maxlength: 64 },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    requestedByRole: {
      type: String,
      enum: ["ADMIN", "SUPPORT_AGENT", "CUSTOMER"],
      required: true,
    },
    reason: { type: String, required: true, trim: true, maxlength: 1000 },
    requestedMinorUnits: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },
    approvedAmountMinor: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      default: 0,
    },
    eligibleMinorUnits: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      required: true,
    },
    paidMinorUnits: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      required: true,
    },
    alreadyRefundedMinorUnits: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      required: true,
    },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    orderStatusAtEvaluation: { type: String, required: true, maxlength: 32 },
    paymentStatusAtEvaluation: { type: String, required: true, maxlength: 32 },
    deterministicDecision: {
      type: deterministicDecisionSchema,
      required: true,
    },
    status: {
      type: String,
      enum: REFUND_REQUEST_STATUSES,
      required: true,
    },
    reviewStatus: {
      type: String,
      enum: REFUND_REVIEW_STATUSES,
      required: true,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAt: { type: Date, default: null },
    reviewReasonCode: {
      type: String,
      enum: REFUND_REASON_CODES,
      default: null,
    },
    executionStatus: {
      type: String,
      enum: REFUND_EXECUTION_STATUSES,
      required: true,
      default: "NOT_STARTED",
    },
    requestIdempotencyKey: { type: String, required: true, maxlength: 128 },
    idempotencyKey: { type: String, maxlength: 128, default: null },
    executionAttemptId: { type: String, maxlength: 64, default: null },
    activeRefundOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      default: null,
    },
    completedRefundId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Refund",
      default: null,
    },
    aiWorkflowIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: "AIWorkflow",
      default: [],
    },
    evaluatedAt: { type: Date, required: true },
    approvedAt: { type: Date, default: null },
    executedAt: { type: Date, default: null },
  },
  { timestamps: true, strict: "throw" },
);

refundRequestSchema.index({ requestNumber: 1 }, { unique: true });
refundRequestSchema.index({ orderId: 1, status: 1 });
refundRequestSchema.index({ customerId: 1, createdAt: -1 });
refundRequestSchema.index(
  { activeRefundOrderId: 1 },
  {
    unique: true,
    partialFilterExpression: { activeRefundOrderId: { $type: "objectId" } },
  },
);
refundRequestSchema.index(
  { customerId: 1, requestIdempotencyKey: 1 },
  { unique: true },
);
refundRequestSchema.index(
  { customerId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string", $gt: "" } },
  },
);

const RefundRequest =
  mongoose.models.RefundRequest ||
  mongoose.model("RefundRequest", refundRequestSchema);

export default RefundRequest;
