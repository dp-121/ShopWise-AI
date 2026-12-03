import axios from "axios";
import apiClient, { hasApiBaseUrl } from "./apiClient.js";

export async function getHealthStatus() {
  if (!hasApiBaseUrl()) {
    throw new Error(
      "Set VITE_API_BASE_URL in frontend/.env to connect to the backend.",
    );
  }

  const healthResponse = await apiClient.get("/health");
  let readiness;

  try {
    const readinessResponse = await apiClient.get("/ready");
    readiness = readinessResponse.data;
  } catch (error) {
    if (!axios.isAxiosError(error) || error.response?.status !== 503) {
      throw error;
    }

    readiness = error.response.data;
  }

  return {
    health: healthResponse.data,
    readiness,
  };
}
