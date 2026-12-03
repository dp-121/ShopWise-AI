import apiClient from "./apiClient.js";

function data(response) {
  return response.data.data;
}

export async function getAIOperationsSummary(params) {
  return data(await apiClient.get("/ai/operations/summary", { params }));
}

export async function listAIWorkflowOperations(params) {
  return data(await apiClient.get("/ai/operations/workflows", { params }));
}

export async function getAIWorkflowOperationsDetail(id) {
  return data(await apiClient.get(`/ai/operations/workflows/${encodeURIComponent(id)}`));
}

export async function getAIRouteOperations() {
  return data(await apiClient.get("/ai/operations/routes"));
}

export async function listAIReservationOperations(params) {
  return data(await apiClient.get("/ai/operations/reservations", { params }));
}

export async function getAIBudget() {
  return data(await apiClient.get("/ai/budget"));
}

export async function listAIUsage(params) {
  return data(await apiClient.get("/ai/usage", { params }));
}

export async function listAuditEvents(params) {
  return data(await apiClient.get("/audit", { params }));
}
