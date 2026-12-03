import mongoose from "mongoose";
import { ORDER_STATUSES, PAYMENT_STATUSES } from "../constants/businessEnums.js";

const orderItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    nameSnapshot: {
      type: String,
      required: true,
      maxlength: 160,
    },
    quantity: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },
    unitPriceMinorUnits: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    lineTotalMinorUnits: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
  },
  { _id: false, strict: "throw" },
);

const orderSchema = new mongoose.Schema(
  {
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    orderNumber: {
      type: String,
      required: true,
      maxlength: 64,
    },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: {
        validator: (items) => items.length > 0,
        message: "An order must contain at least one item.",
      },
    },
    subtotalMinorUnits: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    taxMinorUnits: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    totalMinorUnits: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
    },
    paidMinorUnits: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
      default: 0,
    },
    refundedMinorUnits: {
      type: Number,
      required: true,
      min: 0,
      validate: Number.isSafeInteger,
      default: 0,
    },
    currency: {
      type: String,
      required: true,
      uppercase: true,
      match: /^[A-Z]{3}$/,
    },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: "PENDING",
      required: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "UNPAID",
      required: true,
    },
    supportAssigneeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      maxlength: 128,
    },
  },
  { timestamps: true, strict: "throw" },
);

orderSchema.index({ orderNumber: 1 }, { unique: true });
orderSchema.index({ customerId: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index(
  { customerId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string", $gt: "" } },
  },
);

orderSchema.pre("validate", function validateAmounts() {
  if (
    Number.isSafeInteger(this.subtotalMinorUnits) &&
    Number.isSafeInteger(this.taxMinorUnits) &&
    this.totalMinorUnits !== this.subtotalMinorUnits + this.taxMinorUnits
  ) {
    this.invalidate("totalMinorUnits", "Total must equal subtotal plus tax.");
  }

  if (
    Number.isSafeInteger(this.paidMinorUnits) &&
    Number.isSafeInteger(this.totalMinorUnits) &&
    this.paidMinorUnits > this.totalMinorUnits
  ) {
    this.invalidate("paidMinorUnits", "Paid amount cannot exceed order total.");
  }

  if (
    Number.isSafeInteger(this.refundedMinorUnits) &&
    Number.isSafeInteger(this.paidMinorUnits) &&
    this.refundedMinorUnits > this.paidMinorUnits
  ) {
    this.invalidate("refundedMinorUnits", "Refunded amount cannot exceed paid amount.");
  }

  const expectedSubtotal = this.items.reduce(
    (total, item) => total + item.quantity * item.unitPriceMinorUnits,
    0,
  );
  if (
    this.items.length > 0 &&
    Number.isSafeInteger(expectedSubtotal) &&
    expectedSubtotal !== this.subtotalMinorUnits
  ) {
    this.invalidate("subtotalMinorUnits", "Subtotal must equal the item line totals.");
  }

  for (const [index, item] of this.items.entries()) {
    if (item.quantity * item.unitPriceMinorUnits !== item.lineTotalMinorUnits) {
      this.invalidate(`items.${index}.lineTotalMinorUnits`, "Line total must match quantity and unit price.");
    }
  }
});

const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);

export default Order;
