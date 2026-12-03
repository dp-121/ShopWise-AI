import mongoose from "mongoose";

const activeReservationSchema = new mongoose.Schema(
  {
    reservationId: { type: String, required: true },
    estimatedCostMinorUnits: { type: Number, min: 0, required: true },
    expiresAt: { type: Date, required: true },
  },
  { _id: false, strict: "throw" },
);

const budgetPeriodSchema = new mongoose.Schema(
  {
    periodKey: {
      type: String,
      required: true,
      unique: true,
      match: /^\d{4}-(\d{2}|\d{2}-\d{2})$/,
    },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    configuredLimitMinorUnits: { type: Number, min: 1, required: true },
    warningThresholdMinorUnits: { type: Number, min: 1, required: true },
    committedMinorUnits: { type: Number, min: 0, default: 0, required: true },
    reservedMinorUnits: { type: Number, min: 0, default: 0, required: true },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    activeReservations: {
      type: [activeReservationSchema],
      default: [],
    },
  },
  { timestamps: true, strict: "throw" },
);

budgetPeriodSchema.index({ periodStart: -1 });
budgetPeriodSchema.index({ "activeReservations.expiresAt": 1 });

const BudgetPeriod =
  mongoose.models.BudgetPeriod ||
  mongoose.model("BudgetPeriod", budgetPeriodSchema);

export default BudgetPeriod;
