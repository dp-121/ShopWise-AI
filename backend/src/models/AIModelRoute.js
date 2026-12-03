import mongoose from "mongoose";

const pricingSchema = new mongoose.Schema(
  {
    inputMinorUnitsPerMillionTokens: {
      type: Number,
      min: 1,
      required: true,
    },
    outputMinorUnitsPerMillionTokens: {
      type: Number,
      min: 1,
      required: true,
    },
  },
  { _id: false, strict: "throw" },
);

const aiModelRouteSchema = new mongoose.Schema(
  {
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
      trim: true,
      maxlength: 200,
    },
    routeRole: {
      type: String,
      enum: ["PRIMARY", "VERIFIER", "FALLBACK"],
      required: true,
    },
    temperature: { type: Number, min: 0, max: 2, required: true },
    maxOutputTokens: { type: Number, min: 1, max: 8192, required: true },
    timeoutMs: { type: Number, min: 1000, max: 60000, required: true },
    retryLimit: { type: Number, min: 0, max: 2, required: true },
    repairLimit: { type: Number, min: 0, max: 2, required: true },
    safetyReserveBasisPoints: {
      type: Number,
      min: 10000,
      max: 20000,
      required: true,
    },
    pricing: { type: pricingSchema, required: true },
    verifiedAvailableAt: { type: Date, required: true },
    enabled: { type: Boolean, default: true, required: true },
    priority: { type: Number, min: 0, max: 10, default: 0, required: true },
  },
  { timestamps: true, strict: "throw" },
);

aiModelRouteSchema.index(
  { taskType: 1, provider: 1, priority: 1 },
  { unique: true },
);
aiModelRouteSchema.index({ taskType: 1, enabled: 1, routeRole: 1, priority: 1 });

const AIModelRoute =
  mongoose.models.AIModelRoute ||
  mongoose.model("AIModelRoute", aiModelRouteSchema);

export default AIModelRoute;
