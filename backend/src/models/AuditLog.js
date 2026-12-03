import mongoose from "mongoose";

const auditLogSchema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    actorRole: {
      type: String,
      enum: ["ADMIN", "SUPPORT_AGENT", "CUSTOMER"],
      default: null,
    },
    action: {
      type: String,
      required: true,
      match: /^[A-Z][A-Z0-9_]{1,63}$/,
    },
    entityType: {
      type: String,
      enum: [
        "PRODUCT",
        "ORDER",
        "COMPLAINT",
        "INVOICE",
        "AI_WORKFLOW",
        "REFUND_REQUEST",
        "REFUND",
      ],
      required: true,
    },
    entityId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    outcome: {
      type: String,
      enum: ["SUCCESS", "FAILURE"],
      required: true,
    },
    requestId: {
      type: String,
      required: true,
      maxlength: 128,
    },
    eventKey: {
      type: String,
      maxlength: 300,
    },
    beforeSummary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    afterSummary: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    ipAddress: {
      type: String,
      maxlength: 64,
      default: "",
    },
    userAgent: {
      type: String,
      maxlength: 300,
      default: "",
    },
  },
  { timestamps: { createdAt: true, updatedAt: false }, strict: "throw" },
);

auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ entityType: 1, entityId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: -1, _id: -1 });
auditLogSchema.index(
  { eventKey: 1 },
  { unique: true, partialFilterExpression: { eventKey: { $type: "string", $gt: "" } } },
);

auditLogSchema.pre("save", function preventAuditUpdates() {
  if (!this.isNew) {
    throw new Error("Audit records are append-only.");
  }
});

for (const operation of [
  "updateOne",
  "updateMany",
  "findOneAndUpdate",
  "replaceOne",
  "deleteOne",
  "deleteMany",
  "findOneAndDelete",
]) {
  auditLogSchema.pre(operation, function preventAuditMutation() {
    throw new Error("Audit records are append-only.");
  });
}

const AuditLog = mongoose.models.AuditLog || mongoose.model("AuditLog", auditLogSchema);

export default AuditLog;
