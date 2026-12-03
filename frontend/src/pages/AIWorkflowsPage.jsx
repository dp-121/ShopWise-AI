import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import AdminOperationsNav from "../components/AdminOperationsNav.jsx";
import LoadState, { RetryButton } from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import {
  getAIWorkflowOperationsDetail,
  listAIWorkflowOperations,
} from "../services/aiOperationsService.js";
import { getApiErrorMessage } from "../utils/apiError.js";
import { formatCurrencyMinorUnits } from "../utils/currency.js";

const workflowTypes = [
  "GATEWAY_SMOKE_TEST",
  "COMPLAINT_CLASSIFICATION",
  "INVOICE_EXTRACTION",
];
const workflowStatuses = [
  "PROCESSING",
  "SUCCEEDED",
  "NEEDS_REVIEW",
  "FAILED",
  "BUDGET_BLOCKED",
];

function dateRange() {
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

function Table({ title, children }) {
  return (
    <section className="mt-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 className="font-semibold text-slate-900">{title}</h3>
      <div className="mt-3 overflow-x-auto">{children}</div>
    </section>
  );
}

function WorkflowDetail({ detail, onClose }) {
  return (
    <aside className="mt-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-950">Workflow detail</h2>
          <p className="mt-1 break-all font-mono text-xs text-slate-500">{detail.id}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
          Close detail
        </button>
      </div>

      <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className="text-xs text-slate-500">Type</dt><dd className="mt-1 text-sm font-medium">{detail.workflowType}</dd></div>
        <div><dt className="text-xs text-slate-500">Status</dt><dd className="mt-1"><StatusBadge status={detail.status} /></dd></div>
        <div><dt className="text-xs text-slate-500">Entity</dt><dd className="mt-1 break-all text-sm font-medium">{detail.entityType}{detail.entityId ? ` · ${detail.entityId}` : ""}</dd></div>
        <div><dt className="text-xs text-slate-500">Workflow error code</dt><dd className="mt-1 text-sm font-medium">{detail.errorCode || "None"}</dd></div>
        <div><dt className="text-xs text-slate-500">Created</dt><dd className="mt-1 text-sm font-medium">{timestamp(detail.createdAt)}</dd></div>
        <div><dt className="text-xs text-slate-500">Last updated</dt><dd className="mt-1 text-sm font-medium">{timestamp(detail.updatedAt)}</dd></div>
        <div><dt className="text-xs text-slate-500">Additional provider calls</dt><dd className="mt-1 text-sm font-medium">{detail.retryCount} <span className="text-xs font-normal text-slate-500">(includes retry/repair calls)</span></dd></div>
        <div><dt className="text-xs text-slate-500">Budget decision</dt><dd className="mt-1 text-sm font-medium">{detail.budgetDecision}</dd></div>
        <div><dt className="text-xs text-slate-500">Primary result</dt><dd className="mt-1 text-sm font-medium">{detail.primaryResultStatus}</dd></div>
        <div><dt className="text-xs text-slate-500">Verifier result</dt><dd className="mt-1 text-sm font-medium">{detail.verificationResultStatus}</dd></div>
        <div><dt className="text-xs text-slate-500">Agreement</dt><dd className="mt-1 text-sm font-medium">{detail.agreement}</dd></div>
        <div><dt className="text-xs text-slate-500">Selected route</dt><dd className="mt-1 text-sm font-medium">{detail.selectedRoute ? `${detail.selectedRoute.routeRole || "Role unavailable"} · ${detail.selectedRoute.provider} · ${detail.selectedRoute.modelIdentifier}` : "Not selected"}</dd></div>
      </dl>
      <p className="mt-4 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
        Result contents and prompt/document data are intentionally omitted. Creation and last-update timestamps are persisted; a separate completion timestamp is not tracked.
      </p>

      <Table title="Provider attempts and fallback history">
        {Array.isArray(detail.providerAttempts) && detail.providerAttempts.length ? (
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2">Attempt</th><th>Route</th><th>Outcome</th><th>Usage</th><th>Cost record</th><th>Error</th><th>Time</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {detail.providerAttempts.map((attempt) => (
                <tr key={attempt.providerAttemptId}>
                  <td className="py-3">{attempt.attemptNumber ?? "Not recorded"} · {(attempt.providerAttemptId || "—").slice(0, 8)}</td>
                  <td>{attempt.routeRole || "Role unavailable"} · {attempt.provider} / {attempt.modelIdentifier}</td>
                  <td><StatusBadge status={attempt.outcome} /></td>
                  <td>{attempt.inputTokens ?? "—"} in / {attempt.outputTokens ?? "—"} out<br /><span className="text-xs text-slate-500">{(attempt.usageSource || "UNKNOWN").replaceAll("_", " ")}</span></td>
                  <td>{attempt.costMinorUnits === null ? "Unavailable" : formatCurrencyMinorUnits(attempt.costMinorUnits, attempt.currency)}<br /><span className="text-xs text-slate-500">{(attempt.costSource || "UNKNOWN").replaceAll("_", " ")}</span></td>
                  <td>{attempt.errorCategory || "None"}{attempt.httpStatus ? ` · HTTP ${attempt.httpStatus}` : ""}</td>
                  <td>{timestamp(attempt.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="text-sm text-slate-500">No provider-attempt records are available.</p>}
      </Table>

      <Table title="Budget reservations">
        {Array.isArray(detail.budgetReservations) && detail.budgetReservations.length ? (
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2">Attempt</th><th>Status</th><th>Reserved</th><th>Committed</th><th>Released</th><th>Currency</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {detail.budgetReservations.map((reservation) => (
                <tr key={reservation.providerAttemptId}>
                  <td className="py-3">{reservation.routeRole || "Role unavailable"} · {reservation.attemptNumber ?? "Not recorded"}</td>
                  <td><StatusBadge status={reservation.status} /></td>
                  <td>{formatCurrencyMinorUnits(reservation.estimatedCostMinorUnits, reservation.currency)}</td>
                  <td>{formatCurrencyMinorUnits(reservation.committedMinorUnits, reservation.currency)}</td>
                  <td>{formatCurrencyMinorUnits(reservation.releasedMinorUnits, reservation.currency)}</td>
                  <td>{reservation.currency}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="text-sm text-slate-500">No reservation records are available.</p>}
      </Table>

      <Table title="Related audit events">
        {Array.isArray(detail.auditEvents) && detail.auditEvents.length ? (
          <ul className="divide-y divide-slate-100">
            {detail.auditEvents.map((event) => (
              <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span>{event.action} · {event.outcome}{event.metadata?.errorCategory ? ` · ${event.metadata.errorCategory}` : ""}</span>
                <time className="text-xs text-slate-500">{timestamp(event.createdAt)}</time>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-500">No linked audit events are available.</p>}
      </Table>
    </aside>
  );
}

export default function AIWorkflowsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filters, setFilters] = useState({
    ...dateRange(),
    workflowType: "",
    status: "",
  });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const workflowId = searchParams.get("workflowId");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    listAIWorkflowOperations({
      page,
      limit: 10,
      ...applied,
      ...(applied.workflowType ? {} : { workflowType: undefined }),
      ...(applied.status ? {} : { status: undefined }),
    })
      .then((data) => {
        if (active) setResult(data);
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "Workflow history could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [page, applied]);

  useEffect(() => {
    if (!workflowId) {
      setDetail(null);
      setDetailError("");
      return undefined;
    }

    let active = true;
    setDetailLoading(true);
    setDetailError("");
    getAIWorkflowOperationsDetail(workflowId)
      .then((data) => {
        if (active) setDetail(data);
      })
      .catch((requestError) => {
        if (active) {
          setDetail(null);
          setDetailError(getApiErrorMessage(requestError, "Workflow detail could not be loaded."));
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });
    return () => { active = false; };
  }, [workflowId]);

  function selectWorkflow(id) {
    const next = new URLSearchParams(searchParams);
    next.set("workflowId", id);
    setSearchParams(next);
  }

  function closeDetail() {
    const next = new URLSearchParams(searchParams);
    next.delete("workflowId");
    setSearchParams(next);
  }

  return (
    <div>
      <header className="mb-6">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">Workflow explorer</h1>
        <p className="mt-2 text-sm text-slate-600">Workflow and provider-attempt metadata only; prompts and result contents are not displayed.</p>
      </header>
      <AdminOperationsNav />

      <form
        className="mb-5 grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
          setApplied({ ...filters });
        }}
      >
        <label className="text-sm font-medium text-slate-700">Workflow type
          <select value={filters.workflowType} onChange={(event) => setFilters({ ...filters, workflowType: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">All implemented types</option>
            {workflowTypes.map((type) => <option key={type}>{type}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">Status
          <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2">
            <option value="">All statuses</option>
            {workflowStatuses.map((status) => <option key={status}>{status}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">From (UTC)
          <input type="date" required value={filters.from} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="text-sm font-medium text-slate-700">To (UTC)
          <input type="date" required value={filters.to} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button className="self-end rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white">Apply filters</button>
      </form>

      <LoadState loading={loading} error={error} empty={!result || !Array.isArray(result.items) || result.items.length === 0}>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Workflow</th><th>Related entity</th><th>Status</th><th>Provider / model</th><th>Verifier</th><th>Retries</th><th>Budget</th><th>Created</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(Array.isArray(result?.items) ? result.items : []).map((workflow) => (
                <tr key={workflow.id} className="align-top">
                  <td className="px-4 py-3"><button type="button" onClick={() => selectWorkflow(workflow.id)} className="font-semibold text-brand-700 hover:underline">{workflow.workflowType}</button><span className="mt-1 block font-mono text-[11px] text-slate-500">{workflow.id}</span></td>
                  <td className="py-3">{workflow.entityType}<span className="block break-all text-xs text-slate-500">{workflow.entityId || "—"}</span></td>
                  <td className="py-3"><StatusBadge status={workflow.status} />{workflow.errorCode ? <span className="mt-1 block text-xs text-rose-700">{workflow.errorCode}</span> : null}</td>
                  <td className="py-3">{workflow.selectedRoute ? `${workflow.selectedRoute.provider} · ${workflow.selectedRoute.modelIdentifier}` : "Not selected"}<span className="block text-xs text-slate-500">{workflow.selectedRoute?.routeRole || "Route role unavailable"}</span></td>
                  <td className="py-3">{workflow.agreement}</td>
                  <td className="py-3">{workflow.retryCount}</td>
                  <td className="py-3">{workflow.budgetDecision}</td>
                  <td className="py-3">{timestamp(workflow.createdAt)}<span className="block text-xs text-slate-500">updated {timestamp(workflow.updatedAt)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4">
          <PagePagination pagination={result?.pagination} onPageChange={setPage} />
        </div>
      </LoadState>

      {detailLoading ? <p role="status" className="mt-5 rounded-xl bg-white p-4 text-sm text-slate-600">Loading workflow detail…</p> : null}
      {detailError ? <div role="alert" className="mt-5 rounded-lg bg-rose-50 p-4 text-sm text-rose-700"><p>{detailError}</p><RetryButton /></div> : null}
      {detail ? <WorkflowDetail detail={detail} onClose={closeDetail} /> : null}
    </div>
  );
}
