import mongoose from "mongoose";

const usageLogSchema = new mongoose.Schema(
  {
    workflowId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AIWorkflow",
      required: true,
    },
    requestId: {
      type: String,
      required: true,
      maxlength: 128,
    },
    providerAttemptId: {
      type: String,
      required: true,
      unique: true,
      maxlength: 64,
    },
    taskType: {
      type: String,
      required: true,
      match: /^[A-Z][A-Z0-9_]{1,63}$/,
    },
    provider: {
      type: String,
      enum: ["GEMINI", "GROQ", "OPENROUTER"],
      required: true,
    },
    modelIdentifier: {
      type: String,
      required: true,
      maxlength: 200,
    },
    routeRole: {
      type: String,
      enum: ["PRIMARY", "VERIFIER", "FALLBACK"],
      default: null,
    },
    attemptNumber: { type: Number, min: 1, default: null },
    outcome: {
      type: String,
      enum: ["SUCCESS", "FAILED", "BLOCKED"],
      required: true,
    },
    inputTokens: { type: Number, min: 0, default: null },
    outputTokens: { type: Number, min: 0, default: null },
    totalTokens: { type: Number, min: 0, default: null },
    usageSource: {
      type: String,
      enum: [
        "PROVIDER_REPORTED",
        "DERIVED_FROM_PROVIDER_COUNTS",
        "UNAVAILABLE",
      ],
      required: true,
    },
    estimatedCostMinorUnits: { type: Number, min: 0, required: true },
    costMinorUnits: { type: Number, min: 0, default: null },
    costSource: {
      type: String,
      enum: ["PROVIDER_USAGE", "BOUNDED_ESTIMATE", "UNAVAILABLE"],
      required: true,
    },
    currency: {
      type: String,
      required: true,
      match: /^[A-Z]{3}$/,
    },
    errorCategory: {
      type: String,
      maxlength: 64,
      default: null,
    },
    httpStatus: {
      type: Number,
      min: 100,
      max: 599,
      default: null,
    },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" },
);

usageLogSchema.index({ workflowId: 1, createdAt: 1 });
usageLogSchema.index({ taskType: 1, createdAt: -1 });
usageLogSchema.index({ provider: 1, modelIdentifier: 1, createdAt: -1 });
usageLogSchema.index({ requestId: 1, createdAt: -1 });
usageLogSchema.index({ createdAt: -1, _id: -1 });

const UsageLog =
  mongoose.models.UsageLog || mongoose.model("UsageLog", usageLogSchema);

export default UsageLog;
