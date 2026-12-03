import apiClient from "./apiClient.js";

export async function listCustomers(params) {
  const response = await apiClient.get("/users", { params });
  return response.data.data;
}

export async function getUser(id) {
  const response = await apiClient.get(`/users/${id}`);
  return response.data.data.user;
}
