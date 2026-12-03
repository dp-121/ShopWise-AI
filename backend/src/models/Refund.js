import mongoose from "mongoose";

const refundSchema = new mongoose.Schema(
  {
    refundNumber: { type: String, required: true, maxlength: 64 },
    refundRequestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "RefundRequest",
      required: true,
    },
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
    amountMinorUnits: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },
    currency: { type: String, required: true, match: /^[A-Z]{3}$/ },
    status: { type: String, enum: ["COMPLETED"], required: true },
    simulatedProviderReference: { type: String, required: true, maxlength: 80 },
    executedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    idempotencyKey: { type: String, required: true, maxlength: 128 },
    executedAt: { type: Date, required: true },
  },
  { timestamps: true, strict: "throw" },
);

refundSchema.index({ refundNumber: 1 }, { unique: true });
refundSchema.index({ refundRequestId: 1 }, { unique: true });
refundSchema.index({ orderId: 1, createdAt: -1 });
refundSchema.index(
  { customerId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string", $gt: "" } },
  },
);

const Refund = mongoose.models.Refund || mongoose.model("Refund", refundSchema);

export default Refund;
