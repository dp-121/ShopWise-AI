import apiClient from "./apiClient.js";

export async function listComplaints(params) {
  const response = await apiClient.get("/complaints", { params });
  return response.data.data;
}

export async function getComplaint(id) {
  const response = await apiClient.get(`/complaints/${id}`);
  return response.data.data.complaint;
}

export async function createComplaint(complaint) {
  const response = await apiClient.post("/complaints", complaint);
  return response.data.data.complaint;
}

export async function updateComplaintStatus(id, changes) {
  const response = await apiClient.patch(`/complaints/${id}/status`, changes);
  return response.data.data.complaint;
}

export async function classifyComplaint(id) {
  const response = await apiClient.post(`/complaints/${id}/classify`);
  return response.data.data;
}
