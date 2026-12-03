import mongoose from "mongoose";

const aiWorkflowSchema = new mongoose.Schema(
  {
    workflowType: {
      type: String,
      required: true,
      match: /^[A-Z][A-Z0-9_]{1,63}$/,
    },
    entityType: {
      type: String,
      enum: ["NONE", "ORDER", "COMPLAINT", "INVOICE", "REFUND"],
      default: "NONE",
      required: true,
    },
    entityId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    submittedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    requestId: {
      type: String,
      required: true,
      maxlength: 128,
    },
    promptVersion: {
      type: String,
      required: true,
      maxlength: 80,
    },
    status: {
      type: String,
      enum: [
        "PROCESSING",
        "SUCCEEDED",
        "NEEDS_REVIEW",
        "FAILED",
        "BUDGET_BLOCKED",
      ],
      required: true,
    },
    selectedRoute: {
      provider: { type: String, enum: ["GEMINI", "GROQ", "OPENROUTER"] },
      modelIdentifier: { type: String, maxlength: 200 },
      routeRole: { type: String, enum: ["PRIMARY", "FALLBACK"] },
      verifiedAvailableAt: { type: Date },
    },
    inputMetadata: {
      characterCount: { type: Number, min: 0 },
      byteCount: { type: Number, min: 0 },
    },
    primaryResult: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    verificationResult: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    agreement: {
      type: String,
      enum: ["NOT_REQUIRED", "AGREED", "DISAGREEMENT", "NEEDS_REVIEW"],
      default: "NOT_REQUIRED",
      required: true,
    },
    retryCount: {
      type: Number,
      min: 0,
      default: 0,
      required: true,
    },
    budgetDecision: {
      type: String,
      enum: ["NOT_STARTED", "RESERVED", "BLOCKED", "RECONCILED", "FAILED"],
      default: "NOT_STARTED",
      required: true,
    },
    errorCode: {
      type: String,
      maxlength: 64,
      default: null,
    },
  },
  { timestamps: true, strict: "throw" },
);

aiWorkflowSchema.index({ submittedBy: 1, createdAt: -1 });
aiWorkflowSchema.index({ workflowType: 1, status: 1, createdAt: -1 });
aiWorkflowSchema.index({ createdAt: -1, _id: -1 });
aiWorkflowSchema.index({ requestId: 1 });

const AIWorkflow =
  mongoose.models.AIWorkflow || mongoose.model("AIWorkflow", aiWorkflowSchema);

export default AIWorkflow;
