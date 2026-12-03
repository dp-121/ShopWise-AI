import AuditLog from "../models/AuditLog.js";
import { httpError } from "../utils/httpError.js";

const sensitiveField = /password|token|secret|authorization|api.?key|document|email|phone/i;

function safeSummary(summary) {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) {
    return null;
  }

  const safe = {};

  for (const [field, value] of Object.entries(summary).slice(0, 12)) {
    if (sensitiveField.test(field)) {
      continue;
    }

    if (typeof value === "string") {
      safe[field] = value.slice(0, 200);
    } else if (
      typeof value === "number" &&
      Number.isFinite(value)
    ) {
      safe[field] = value;
    } else if (typeof value === "boolean" || value === null) {
      safe[field] = value;
    }
  }

  return safe;
}

export async function appendAuditEvent({
  request,
  action,
  entityType,
  entityId,
  outcome = "SUCCESS",
  beforeSummary = null,
  afterSummary = null,
  metadata = {},
  session = null,
}) {
  const eventKey = request.requestId
    ? `${request.requestId}:${action}:${entityType}:${entityId}`
    : undefined;
  const audit = {
    actorId: request.user?._id || null,
    actorRole: request.user?.role || null,
    action,
    entityType,
    entityId,
    outcome,
    requestId: request.requestId || "unknown",
    eventKey,
    beforeSummary: safeSummary(beforeSummary),
    afterSummary: safeSummary(afterSummary),
    metadata: safeSummary(metadata) || {},
    ipAddress: request.ip || "",
    userAgent: request.get("user-agent") || "",
  };

  try {
    const [created] = await AuditLog.create([audit], session ? { session } : {});
    return created;
  } catch (error) {
    if (error?.code === 11000 && eventKey) {
      const existing = await AuditLog.findOne({ eventKey }).session(session);
      if (existing) {
        return existing;
      }
    }

    console.error(
      `[audit] Append failed request=${request.requestId || "unknown"} action=${action} error=${error.name || "Error"}.`,
    );
    throw httpError(
      503,
      "AUDIT_WRITE_FAILED",
      "The business operation may have been committed, but its audit record could not be confirmed. Verify current state before retrying.",
    );
  }
}
