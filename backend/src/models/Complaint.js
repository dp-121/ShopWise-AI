import mongoose from "mongoose";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_SEVERITIES,
  COMPLAINT_STATUSES,
} from "../constants/businessEnums.js";

const complaintSchema = new mongoose.Schema(
  {
    customerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      default: null,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 3,
      maxlength: 160,
    },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 5000,
    },
    category: {
      type: String,
      enum: COMPLAINT_CATEGORIES,
      required: true,
    },
    severity: {
      type: String,
      enum: COMPLAINT_SEVERITIES,
      required: true,
    },
    status: {
      type: String,
      enum: COMPLAINT_STATUSES,
      default: "OPEN",
      required: true,
    },
    missingFields: {
      type: [String],
      default: [],
    },
    assigneeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    aiWorkflowIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    resolutionSummary: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: "",
    },
  },
  { timestamps: true, strict: "throw" },
);

complaintSchema.index({ customerId: 1, createdAt: -1 });
complaintSchema.index({ orderId: 1 });
complaintSchema.index({ status: 1, assigneeId: 1 });

const Complaint = mongoose.models.Complaint || mongoose.model("Complaint", complaintSchema);

export default Complaint;
