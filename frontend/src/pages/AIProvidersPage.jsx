import { useEffect, useState } from "react";
import AdminOperationsNav from "../components/AdminOperationsNav.jsx";
import LoadState from "../components/LoadState.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { getAIRouteOperations } from "../services/aiOperationsService.js";
import { getApiErrorMessage } from "../utils/apiError.js";
import { formatCurrencyMinorUnits } from "../utils/currency.js";

function timestamp(value) {
  return value ? new Date(value).toLocaleString() : "Not recorded";
}

export default function AIProvidersPage() {
  const [routes, setRoutes] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    getAIRouteOperations()
      .then((data) => {
        if (active) setRoutes(data);
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "Provider routes could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  return (
    <div>
      <header className="mb-6">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Provider and model monitoring</h1>
        <p className="mt-2 text-sm text-slate-600">Read-only effective route configuration. Provider health is not tracked by the current backend.</p>
      </header>
      <AdminOperationsNav />
      <LoadState loading={loading} error={error} empty={!routes || routes.length === 0}>
        <div className="grid gap-4">
          {routes?.map((task) => (
            <section key={task.taskType} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-slate-950">{task.taskType}</h2>
                  <p className="mt-1 text-xs text-slate-500">Configuration source: {task.source}</p>
                </div>
                <StatusBadge status={task.configured ? "CONFIGURED" : "NOT_CONFIGURED"} />
              </div>
              {task.configurationError ? (
                <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  Route configuration is unavailable ({task.configurationError}). No provider health check is performed.
                </p>
              ) : null}
              {Array.isArray(task.routes) && task.routes.length ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2">Role</th><th>Provider / model</th><th>Enabled</th><th>Verified available at</th><th>Pricing</th></tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {task.routes.map((route) => (
                        <tr key={`${task.taskType}-${route.routeRole}-${route.provider}-${route.modelIdentifier}`}>
                          <td className="py-3"><StatusBadge status={route.routeRole} /></td>
                          <td><span className="font-medium">{route.provider}</span><span className="block text-xs text-slate-500">{route.modelIdentifier}</span></td>
                          <td>{route.enabled ? "Enabled" : "Disabled"}</td>
                          <td>{timestamp(route.verifiedAvailableAt)}</td>
                          <td>
                            {route.pricingAvailable ? (
                              <span>
                                Input {formatCurrencyMinorUnits(route.pricing.inputMinorUnitsPerMillionTokens, route.currency)} / million tokens · Output {formatCurrencyMinorUnits(route.pricing.outputMinorUnitsPerMillionTokens, route.currency)} / million tokens
                              </span>
                            ) : "Pricing unavailable"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-3 text-sm text-slate-500">No route records are configured for this task.</p>
              )}
              {(Array.isArray(task.routes) ? task.routes : []).some((route) => route.pricingAvailable) ? (
                <p className="mt-3 text-xs text-slate-500">
                  Prices are operator-configured estimates; they are not provider invoices or a live availability guarantee.
                </p>
              ) : null}
            </section>
          ))}
        </div>
      </LoadState>
    </div>
  );
}
