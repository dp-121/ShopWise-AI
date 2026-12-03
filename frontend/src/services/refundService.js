import apiClient from "./apiClient.js";

export async function createRefundRequest(input) {
  const response = await apiClient.post("/refunds/request", input);
  return response.data.data;
}

export async function listRefundRequests(params = {}) {
  const response = await apiClient.get("/refunds", { params });
  return response.data.data;
}

export async function getRefundRequest(id) {
  const response = await apiClient.get(`/refunds/${id}`);
  return response.data.data.refundRequest;
}

export async function evaluateRefundRequest(id) {
  const response = await apiClient.post(`/refunds/${id}/analyze`);
  return response.data.data.refundRequest;
}

export async function approveRefundRequest(id, idempotencyKey) {
  const response = await apiClient.post(`/refunds/${id}/approve`, {
    expectedStatus: "NEEDS_REVIEW",
    idempotencyKey,
  });
  return response.data.data;
}

export async function rejectRefundRequest(id) {
  const response = await apiClient.post(`/refunds/${id}/reject`, {
    expectedStatus: "NEEDS_REVIEW",
    reasonCode: "ADMIN_REJECTED",
  });
  return response.data.data.refundRequest;
}
