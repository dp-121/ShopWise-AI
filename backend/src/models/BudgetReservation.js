import mongoose from "mongoose";

const budgetReservationSchema = new mongoose.Schema(
  {
    reservationId: {
      type: String,
      required: true,
      unique: true,
      maxlength: 64,
    },
    providerAttemptId: {
      type: String,
      required: true,
      unique: true,
      maxlength: 64,
    },
    workflowId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AIWorkflow",
      required: true,
    },
    taskType: { type: String, required: true },
    provider: {
      type: String,
      enum: ["GEMINI", "GROQ", "OPENROUTER"],
      required: true,
    },
    modelIdentifier: { type: String, required: true, maxlength: 200 },
    routeRole: {
      type: String,
      enum: ["PRIMARY", "VERIFIER", "FALLBACK"],
      default: null,
    },
    attemptNumber: { type: Number, min: 1, default: null },
    requestId: { type: String, required: true, maxlength: 128 },
    periodKey: { type: String, required: true },
    estimatedCostMinorUnits: { type: Number, min: 0, required: true },
    actualCostMinorUnits: { type: Number, min: 0, default: null },
    committedMinorUnits: { type: Number, min: 0, default: 0, required: true },
    releasedMinorUnits: { type: Number, min: 0, default: 0, required: true },
    status: {
      type: String,
      enum: [
        "RESERVING",
        "RESERVED",
        "CALLING",
        "RECONCILING",
        "COMMITTED",
        "RELEASED",
        "EXPIRED",
        "FAILED",
      ],
      required: true,
    },
    reconciliationStatus: {
      type: String,
      enum: ["COMMITTED", "RELEASED", "EXPIRED"],
      default: null,
    },
    expiresAt: { type: Date, required: true },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
  },
  { timestamps: true, strict: "throw" },
);

budgetReservationSchema.index({ workflowId: 1 });
budgetReservationSchema.index({ periodKey: 1, status: 1 });
budgetReservationSchema.index({ expiresAt: 1 });
budgetReservationSchema.index({ createdAt: -1, _id: -1 });

const BudgetReservation =
  mongoose.models.BudgetReservation ||
  mongoose.model("BudgetReservation", budgetReservationSchema);

export default BudgetReservation;
