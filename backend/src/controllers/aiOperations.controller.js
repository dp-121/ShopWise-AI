import {
  getAIOperationsSummary,
  getAIBudget,
  getAIWorkflowOperationsDetail as loadAIWorkflowOperationsDetail,
  getAIRouteOperations,
  getAIWorkflowById,
  listAIReservationOperations,
  listAIUsage,
  listAIWorkflows,
  listAIWorkflowOperations,
} from "../services/ai/aiOperations.service.js";

function sendSuccess(request, response, data) {
  response.status(200).json({
    success: true,
    data,
    requestId: request.requestId,
  });
}

export async function getAIWorkflows(request, response) {
  sendSuccess(request, response, await listAIWorkflows(request.validatedQuery));
}

export async function getAIWorkflowOperations(request, response) {
  sendSuccess(
    request,
    response,
    await listAIWorkflowOperations(request.validatedQuery),
  );
}

export async function getAIWorkflowOperationsDetail(request, response) {
  sendSuccess(
    request,
    response,
    await loadAIWorkflowOperationsDetail(request.validatedParams.id),
  );
}

export async function getAIOperationsSummarySnapshot(request, response) {
  sendSuccess(
    request,
    response,
    await getAIOperationsSummary(request.validatedQuery),
  );
}

export async function getAIRouteOperationsSnapshot(request, response) {
  sendSuccess(request, response, await getAIRouteOperations());
}

export async function getAIReservationOperations(request, response) {
  sendSuccess(
    request,
    response,
    await listAIReservationOperations(request.validatedQuery),
  );
}

export async function getAIWorkflow(request, response) {
  sendSuccess(
    request,
    response,
    await getAIWorkflowById({
      id: request.validatedParams.id,
      user: request.user,
    }),
  );
}

export async function getAIUsage(request, response) {
  sendSuccess(request, response, await listAIUsage(request.validatedQuery));
}

export async function getAIBudgetSnapshot(request, response) {
  sendSuccess(request, response, await getAIBudget());
}
