import apiClient from "./apiClient.js";

async function getSession(response) {
  return response.data.data;
}

export async function register(details) {
  return getSession(await apiClient.post("/auth/register", details));
}

export async function login(credentials) {
  return getSession(await apiClient.post("/auth/login", credentials));
}

export async function getCurrentUser() {
  const response = await apiClient.get("/auth/me");
  return response.data.data.user;
}

export async function logout() {
  const response = await apiClient.post("/auth/logout");
  return response.data.data;
}
