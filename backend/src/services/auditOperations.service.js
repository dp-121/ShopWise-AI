import AuditLog from "../models/AuditLog.js";

const publicMetadataFields = new Set([
  "reasonCode",
  "errorCategory",
  "errorCode",
  "provider",
  "modelIdentifier",
  "workflowType",
  "providerAttemptId",
  "routeRole",
  "attemptNumber",
  "status",
  "agreement",
  "retryCount",
]);

function dateFilter(from, to) {
  if (!from) {
    return null;
  }

  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return { $gte: start, $lt: end };
}

export function toAuditDto(event) {
  const metadata = {};
  for (const [key, value] of Object.entries(event.metadata || {})) {
    if (
      publicMetadataFields.has(key) &&
      (typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean")
    ) {
      metadata[key] = value;
    }
  }

  return {
    id: event._id,
    actorId: event.actorId,
    actorRole: event.actorRole,
    action: event.action,
    entityType: event.entityType,
    entityId: event.entityId,
    outcome: event.outcome,
    requestId: event.requestId,
    metadata,
    createdAt: event.createdAt,
  };
}

export async function listAuditEvents(query) {
  const filter = {
    ...(query.actorId ? { actorId: query.actorId } : {}),
    ...(query.action ? { action: query.action } : {}),
    ...(query.entityType ? { entityType: query.entityType } : {}),
    ...(query.entityId ? { entityId: query.entityId } : {}),
    ...(query.outcome ? { outcome: query.outcome } : {}),
  };
  const createdAt = dateFilter(query.from, query.to);
  if (createdAt) {
    filter.createdAt = createdAt;
  }

  const [events, total] = await Promise.all([
    AuditLog.find(filter)
      .select("actorId actorRole action entityType entityId outcome requestId metadata createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    AuditLog.countDocuments(filter),
  ]);

  return {
    items: events.map(toAuditDto),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}
