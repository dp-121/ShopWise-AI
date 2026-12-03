import { listAuditEvents } from "../services/auditOperations.service.js";

function sendSuccess(request, response, data) {
  response.status(200).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function getAuditEvents(request, response) {
  sendSuccess(request, response, await listAuditEvents(request.validatedQuery));
}

export async function getEntityAuditEvents(request, response) {
  sendSuccess(
    request,
    response,
    await listAuditEvents({
      ...request.validatedQuery,
      entityType: request.validatedParams.type,
      entityId: request.validatedParams.id,
    }),
  );
}
