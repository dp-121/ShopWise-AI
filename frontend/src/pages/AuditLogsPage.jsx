import { useEffect, useState } from "react";
import LoadState from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { listAuditEvents } from "../services/aiOperationsService.js";
import { getApiErrorMessage } from "../utils/apiError.js";

const entityTypes = [
  "PRODUCT",
  "ORDER",
  "COMPLAINT",
  "INVOICE",
  "AI_WORKFLOW",
  "REFUND_REQUEST",
  "REFUND",
];

function monthRange() {
  const now = new Date();
  return {
    from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10),
    to: now.toISOString().slice(0, 10),
  };
}

function timestamp(value) {
  return value ? new Date(value).toLocaleString() : "Not recorded";
}

export default function AuditLogsPage() {
  const [filters, setFilters] = useState({
    ...monthRange(),
    actorId: "",
    action: "",
    entityType: "",
    outcome: "",
  });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const params = {
      page,
      limit: 20,
      from: applied.from,
      to: applied.to,
      ...(applied.actorId ? { actorId: applied.actorId.trim() } : {}),
      ...(applied.action ? { action: applied.action.trim().toUpperCase() } : {}),
      ...(applied.entityType ? { entityType: applied.entityType } : {}),
      ...(applied.outcome ? { outcome: applied.outcome } : {}),
    };
    listAuditEvents(params)
      .then((data) => {
        if (active) setResult(data);
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "Audit records could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [page, applied]);

  return (
    <div>
      <header className="mb-6">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Administration</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Audit logs</h1>
        <p className="mt-2 text-sm text-slate-600">Append-only records with safe metadata only. This interface cannot edit or delete audit entries.</p>
      </header>

      <form
        className="mb-5 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setApplied({ ...filters });
        }}
      >
        <label className="text-sm font-medium text-slate-700">Actor ID
          <input value={filters.actorId} onChange={(event) => setFilters({ ...filters, actorId: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="MongoDB ObjectId" />
        </label>
        <label className="text-sm font-medium text-slate-700">Action
          <input value={filters.action} onChange={(event) => setFilters({ ...filters, action: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" placeholder="e.g. AI_WORKFLOW_FAILED" />
        </label>
        <label className="text-sm font-medium text-slate-700">Entity type
          <select value={filters.entityType} onChange={(event) => setFilters({ ...filters, entityType: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">All entity types</option>
            {entityTypes.map((type) => <option key={type}>{type}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Outcome
          <select value={filters.outcome} onChange={(event) => setFilters({ ...filters, outcome: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">All outcomes</option>
            <option>SUCCESS</option>
            <option>FAILURE</option>
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">From (UTC)
          <input type="date" required value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="text-sm font-medium text-slate-700">To (UTC)
          <input type="date" required value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button className="w-fit rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white lg:col-span-3">Apply filters</button>
      </form>

      <LoadState loading={loading} error={error} empty={!result || !Array.isArray(result.items) || result.items.length === 0} emptyMessage="No audit records match the selected filters.">
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Timestamp</th><th>Actor / role</th><th>Action</th><th>Entity</th><th>Outcome</th><th>Reason / error</th><th>Request ID</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(Array.isArray(result?.items) ? result.items : []).map((event) => (
                <tr key={event.id} className="align-top">
                  <td className="px-4 py-3">{timestamp(event.createdAt)}</td>
                  <td className="py-3"><span className="break-all font-mono text-xs">{event.actorId || "System"}</span><span className="block text-xs text-slate-500">{event.actorRole || "Unknown role"}</span></td>
                  <td className="py-3 font-medium">{event.action}</td>
                  <td className="py-3">{event.entityType}<span className="block break-all font-mono text-xs text-slate-500">{event.entityId || "—"}</span></td>
                  <td className="py-3"><StatusBadge status={event.outcome} /></td>
                  <td className="py-3">
                    {event.metadata?.reasonCode || event.metadata?.errorCategory || event.metadata?.errorCode || "—"}
                    {event.metadata?.provider ? <span className="block text-xs text-slate-500">{event.metadata.provider} · {event.metadata.modelIdentifier || "Model not recorded"}</span> : null}
                  </td>
                  <td className="py-3 break-all font-mono text-xs">{event.requestId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4"><PagePagination pagination={result?.pagination} onPageChange={setPage} /></div>
      </LoadState>
    </div>
  );
}
