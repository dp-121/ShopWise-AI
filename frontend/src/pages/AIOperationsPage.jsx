import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AdminOperationsNav from "../components/AdminOperationsNav.jsx";
import LoadState, { RetryButton } from "../components/LoadState.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import {
  getAIBudget,
  getAIOperationsSummary,
} from "../services/aiOperationsService.js";
import { getApiErrorMessage } from "../utils/apiError.js";
import { formatCurrencyMinorUnits } from "../utils/currency.js";

function utcMonthRange() {
  const now = new Date();
  return {
    from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toISOString()
      .slice(0, 10),
    to: now.toISOString().slice(0, 10),
  };
}

function MetricCard({ label, value, note }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">{value}</p>
      {note ? <p className="mt-2 text-xs text-slate-500">{note}</p> : null}
    </article>
  );
}

function formatTimestamp(value) {
  return value ? new Date(value).toLocaleString() : "Not recorded";
}

export default function AIOperationsPage() {
  const [range, setRange] = useState(utcMonthRange);
  const [appliedRange, setAppliedRange] = useState(utcMonthRange);
  const [summary, setSummary] = useState(null);
  const [budget, setBudget] = useState(null);
  const [error, setError] = useState("");
  const [budgetError, setBudgetError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setBudgetError("");

    Promise.allSettled([
      getAIOperationsSummary(appliedRange),
      getAIBudget(),
    ]).then(([summaryResult, budgetResult]) => {
      if (!active) {
        return;
      }

      if (summaryResult.status === "fulfilled") {
        setSummary(summaryResult.value);
      } else {
        setError(getApiErrorMessage(summaryResult.reason, "AI operations data could not be loaded."));
      }
      if (budgetResult.status === "fulfilled") {
        setBudget(budgetResult.value);
      } else {
        setBudgetError(getApiErrorMessage(budgetResult.reason, "Budget data is temporarily unavailable."));
      }
    }).finally(() => {
      if (active) {
        setLoading(false);
      }
    });

    return () => {
      active = false;
    };
  }, [appliedRange]);

  const costs = Array.isArray(summary?.usageTotals) ? summary.usageTotals : [];
  const workflows = summary?.workflows;
  const providerModelUsage = Array.isArray(summary?.providerModelUsage)
    ? summary.providerModelUsage
    : [];
  const recentWorkflows = Array.isArray(summary?.recentWorkflows)
    ? summary.recentWorkflows
    : [];

  return (
    <div>
      <header className="mb-6">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">
          Administration
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
          AI Operations
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Persisted workflow, usage, and budget records. Cost figures are estimates, not provider invoices.
        </p>
      </header>
      <AdminOperationsNav />

      <form
        className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4"
        onSubmit={(event) => {
          event.preventDefault();
          setAppliedRange({ ...range });
        }}
      >
        <label className="text-sm font-medium text-slate-700">
          From (UTC)
          <input
            type="date"
            required
            value={range.from}
            onChange={(event) => setRange({ ...range, from: event.target.value })}
            className="mt-1 block rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        <label className="text-sm font-medium text-slate-700">
          To (UTC)
          <input
            type="date"
            required
            value={range.to}
            onChange={(event) => setRange({ ...range, to: event.target.value })}
            className="mt-1 block rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
        <button className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white">
          Apply period
        </button>
        <span className="text-xs text-slate-500">
          Reporting period: {summary?.period?.from || appliedRange.from} to {summary?.period?.to || appliedRange.to} (UTC)
        </span>
      </form>

      <LoadState loading={loading} error={error} empty={!summary}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard label="Total workflows" value={workflows?.total ?? 0} />
          <MetricCard label="Successful" value={workflows?.succeeded ?? 0} />
          <MetricCard label="Failed" value={workflows?.failed ?? 0} />
          <MetricCard label="Needs human review" value={workflows?.needsReview ?? 0} />
        </div>

        <section className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {costs.length ? costs.map((item) => (
            <article key={item.currency} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="font-semibold text-slate-900">Usage totals · {item.currency}</h2>
              <dl className="mt-3 grid gap-2 text-sm">
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Input tokens</dt><dd className="font-medium">{item.inputTokens.toLocaleString()}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Output tokens</dt><dd className="font-medium">{item.outputTokens.toLocaleString()}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Token counts unavailable</dt><dd className="font-medium">{item.unknownTokenAttempts}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Reserved cost estimates</dt><dd className="font-medium">{formatCurrencyMinorUnits(item.reservedEstimateMinorUnits, item.currency)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Usage-derived cost</dt><dd className="font-medium">{formatCurrencyMinorUnits(item.usageDerivedCostMinorUnits, item.currency)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Bounded estimates</dt><dd className="font-medium">{formatCurrencyMinorUnits(item.boundedEstimateMinorUnits, item.currency)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-500">Pricing unavailable</dt><dd className="font-medium">{item.unavailablePricingAttempts}</dd></div>
              </dl>
            </article>
          )) : (
            <p className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
              No provider usage was recorded for this period.
            </p>
          )}
        </section>

        <section className="mt-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Current budget period</h2>
              <p className="mt-1 text-xs text-slate-500">
                Budget accounting is backend-owned; committed amounts may include bounded estimates.
              </p>
            </div>
            <Link to="/ai-operations/budget" className="text-sm font-semibold text-brand-700">
              View budget details
            </Link>
          </div>
          {budgetError ? <div role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800"><p>{budgetError}</p><RetryButton className="border-amber-300 text-amber-900 hover:bg-amber-100" /></div> : null}
          {budget ? (
            budget.configured ? (
              <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div><dt className="text-xs text-slate-500">Period</dt><dd className="mt-1 text-sm font-medium">{budget.periodKey} · {budget.currency}</dd></div>
                <div><dt className="text-xs text-slate-500">Committed</dt><dd className="mt-1 text-sm font-medium">{formatCurrencyMinorUnits(budget.committedMinorUnits, budget.currency)}</dd></div>
                <div><dt className="text-xs text-slate-500">Reserved</dt><dd className="mt-1 text-sm font-medium">{formatCurrencyMinorUnits(budget.reservedMinorUnits, budget.currency)}</dd></div>
                <div><dt className="text-xs text-slate-500">Remaining</dt><dd className="mt-1 text-sm font-medium">{formatCurrencyMinorUnits(budget.remainingMinorUnits, budget.currency)}</dd></div>
              </dl>
            ) : (
              <p className="mt-3 text-sm text-amber-800">Budget limit is not configured; budget totals are unavailable.</p>
            )
          ) : null}
        </section>

        <section className="mt-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-semibold text-slate-900">Provider and model usage</h2>
          {providerModelUsage.length ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate-500">
                  <tr><th className="py-2">Provider / model</th><th>Currency</th><th>Attempts</th><th>Success / failed / blocked</th><th>Tokens in / out</th><th>Reserved estimate</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {providerModelUsage.map((item) => (
                    <tr key={`${item.provider}-${item.modelIdentifier}-${item.currency}`}>
                      <td className="py-3"><span className="font-medium">{item.provider}</span><span className="block text-xs text-slate-500">{item.modelIdentifier}</span></td>
                      <td>{item.currency}</td><td>{item.attempts}</td>
                      <td>{item.succeeded} / {item.failed} / {item.blocked}</td>
                      <td>{item.inputTokens.toLocaleString()} / {item.outputTokens.toLocaleString()}</td>
                      <td>{formatCurrencyMinorUnits(item.reservedEstimateMinorUnits, item.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="mt-3 text-sm text-slate-500">No provider attempts were recorded for this period.</p>}
        </section>

        <section className="mt-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold text-slate-900">Recent workflow activity</h2>
            <Link to="/ai-operations/workflows" className="text-sm font-semibold text-brand-700">Explore workflows</Link>
          </div>
          {recentWorkflows.length ? (
            <ul className="mt-3 divide-y divide-slate-100">
              {recentWorkflows.map((workflow) => (
                <li key={workflow.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div>
                    <Link to={`/ai-operations/workflows?workflowId=${workflow.id}`} className="font-medium text-brand-700 hover:underline">
                      {workflow.workflowType}
                    </Link>
                    <p className="mt-1 text-xs text-slate-500">
                      {workflow.entityType}{workflow.entityId ? ` · ${workflow.entityId}` : ""} · {formatTimestamp(workflow.createdAt)}
                    </p>
                  </div>
                  <StatusBadge status={workflow.status} />
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-sm text-slate-500">No AI workflows were recorded for this period.</p>}
        </section>
      </LoadState>
    </div>
  );
}
