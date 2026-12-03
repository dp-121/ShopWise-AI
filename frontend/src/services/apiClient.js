import axios from "axios";
import { clearAccessToken, getAccessToken } from "./tokenStore.js";

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();

const apiClient = axios.create({
  baseURL: apiBaseUrl,
  timeout: 60000,
  headers: {
    Accept: "application/json",
  },
});

apiClient.interceptors.request.use((config) => {
  const token = getAccessToken();

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (
      error.response?.status === 401 &&
      getAccessToken() &&
      !error.config?.url?.startsWith("/auth/login") &&
      !error.config?.url?.startsWith("/auth/register")
    ) {
      clearAccessToken();
      globalThis.dispatchEvent?.(
        new globalThis.CustomEvent("shopwise:auth-expired"),
      );
    }
    return Promise.reject(error);
  },
);

export function hasApiBaseUrl() {
  return Boolean(apiBaseUrl);
}

export default apiClient;
