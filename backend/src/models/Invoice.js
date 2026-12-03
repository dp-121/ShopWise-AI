import mongoose from "mongoose";
import {
  INVOICE_DOCUMENT_STATUSES,
  INVOICE_OCR_STATUSES,
  INVOICE_PARSER_STATUSES,
  INVOICE_VALIDATION_STATUSES,
} from "../constants/businessEnums.js";

const parserMetadataSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: INVOICE_PARSER_STATUSES,
      required: true,
    },
    pageCount: {
      type: Number,
      min: 0,
      validate: (value) => value === null || Number.isSafeInteger(value),
      default: null,
    },
    extractedCharacterCount: {
      type: Number,
      min: 0,
      validate: Number.isSafeInteger,
      default: 0,
    },
    textTruncated: {
      type: Boolean,
      default: false,
    },
  },
  { _id: false, strict: "throw" },
);

const invoiceSchema = new mongoose.Schema(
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
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    originalFileName: {
      type: String,
      required: true,
      maxlength: 255,
    },
    storedFileKey: {
      type: String,
      required: true,
      maxlength: 80,
    },
    mimeType: {
      type: String,
      enum: [
        "application/pdf",
        "image/png",
        "image/jpeg",
        "image/tiff",
        "text/plain",
        "text/csv",
      ],
      required: true,
    },
    fileSize: {
      type: Number,
      required: true,
      min: 1,
      validate: Number.isSafeInteger,
    },
    documentStatus: {
      type: String,
      enum: INVOICE_DOCUMENT_STATUSES,
      default: "UPLOADED",
      required: true,
    },
    parserMetadata: {
      type: parserMetadataSchema,
      required: true,
    },
    extractedData: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({}),
    },
    extractionFingerprint: {
      type: String,
      match: /^[a-f0-9]{64}$/,
      default: null,
    },
    missingFields: {
      type: [String],
      default: [],
    },
    contradictions: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    validationStatus: {
      type: String,
      enum: INVOICE_VALIDATION_STATUSES,
      default: "PENDING",
      required: true,
    },
    ocrStatus: {
      type: String,
      enum: INVOICE_OCR_STATUSES,
      required: true,
    },
    sourceSha256: {
      type: String,
      required: true,
      match: /^[a-f0-9]{64}$/,
    },
    chunkIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    aiWorkflowIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
  },
  { timestamps: true, strict: "throw" },
);

invoiceSchema.index({ customerId: 1, createdAt: -1 });
invoiceSchema.index({ orderId: 1 });
invoiceSchema.index({ sourceSha256: 1 });
invoiceSchema.index({ validationStatus: 1 });
invoiceSchema.index(
  { customerId: 1, sourceSha256: 1 },
  {
    unique: true,
    partialFilterExpression: {
      sourceSha256: { $type: "string", $gt: "" },
    },
  },
);

const Invoice = mongoose.models.Invoice || mongoose.model("Invoice", invoiceSchema);

export default Invoice;
