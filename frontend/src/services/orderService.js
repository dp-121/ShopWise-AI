import apiClient from "./apiClient.js";

export async function createOrder(input) {
  const response = await apiClient.post("/orders", input);
  return response.data.data.order;
}

export async function listOrders(params) {
  const response = await apiClient.get("/orders", { params });
  return response.data.data;
}

export async function getOrder(id) {
  const response = await apiClient.get(`/orders/${id}`);
  return response.data.data.order;
}

export async function updateOrderStatus(id, status) {
  const response = await apiClient.patch(`/orders/${id}/status`, { status });
  return response.data.data.order;
}
