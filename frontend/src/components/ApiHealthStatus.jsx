import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import { getHealthStatus } from "../services/healthService.js";

function getErrorMessage(error) {
  if (axios.isAxiosError(error) && error.response?.status) {
    return `Backend returned HTTP ${error.response.status}.`;
  }

  return error instanceof Error ? error.message : "The backend could not be reached.";
}

export default function ApiHealthStatus() {
  const [result, setResult] = useState(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [isLoading, setIsLoading] = useState(true);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage("");

    try {
      setResult(await getHealthStatus());
    } catch (error) {
      setResult(null);
      setErrorMessage(getErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const apiIsRunning = result?.health?.data?.status === "ok";
  const databaseState =
    result?.readiness?.data?.database?.state ||
    result?.health?.data?.database?.state;
  const databaseIsReady =
    result?.readiness?.data?.status === "ready" &&
    result?.readiness?.data?.database?.connected === true;

  return (
    <section
      aria-labelledby="health-title"
      className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-7"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="health-title" className="text-lg font-semibold text-slate-950">
            Connection status
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Live API and database readiness checks
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={isLoading}
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60"
        >
          {isLoading ? "Checking..." : "Refresh"}
        </button>
      </div>

      <div className="mt-6 space-y-4" aria-live="polite">
        {errorMessage ? (
          <p className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {errorMessage}
          </p>
        ) : null}

        <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
          <span className="text-sm font-medium text-slate-700">API process</span>
          <span
            className={
              apiIsRunning
                ? "text-sm font-semibold text-emerald-700"
                : "text-sm font-semibold text-slate-500"
            }
          >
            {isLoading ? "Checking" : apiIsRunning ? "Running" : "Unavailable"}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
          <span className="text-sm font-medium text-slate-700">MongoDB</span>
          <span
            className={
              databaseIsReady
                ? "text-sm font-semibold text-emerald-700"
                : "text-sm font-semibold text-amber-700"
            }
          >
            {isLoading ? "Checking" : databaseIsReady ? "Ready" : databaseState || "Unknown"}
          </span>
        </div>
      </div>
    </section>
  );
}
