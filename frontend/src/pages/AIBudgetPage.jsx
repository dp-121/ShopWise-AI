import { useEffect, useState } from "react";
import AdminOperationsNav from "../components/AdminOperationsNav.jsx";
import LoadState, { RetryButton } from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import {
  getAIBudget,
  listAIReservationOperations,
  listAIUsage,
} from "../services/aiOperationsService.js";
import { getApiErrorMessage } from "../utils/apiError.js";
import { formatCurrencyMinorUnits } from "../utils/currency.js";

const reservationStatuses = [
  "RESERVING",
  "RESERVED",
  "CALLING",
  "RECONCILING",
  "COMMITTED",
  "RELEASED",
  "EXPIRED",
  "FAILED",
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

export default function AIBudgetPage() {
  const [range, setRange] = useState(monthRange);
  const [appliedRange, setAppliedRange] = useState(monthRange);
  const [status, setStatus] = useState("");
  const [appliedStatus, setAppliedStatus] = useState("");
  const [reservationPage, setReservationPage] = useState(1);
  const [usagePage, setUsagePage] = useState(1);
  const [budget, setBudget] = useState(null);
  const [reservations, setReservations] = useState(null);
  const [usage, setUsage] = useState(null);
  const [budgetError, setBudgetError] = useState("");
  const [reservationError, setReservationError] = useState("");
  const [usageError, setUsageError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setBudgetError("");
    setReservationError("");
    setUsageError("");
    Promise.allSettled([
      getAIBudget(),
      listAIReservationOperations({
        page: reservationPage,
        limit: 10,
        ...appliedRange,
        ...(appliedStatus ? { status: appliedStatus } : {}),
      }),
      listAIUsage({
        page: usagePage,
        limit: 10,
        ...appliedRange,
      }),
    ]).then(([budgetResult, reservationResult, usageResult]) => {
      if (!active) return;
      if (budgetResult.status === "fulfilled") setBudget(budgetResult.value);
      else setBudgetError(getApiErrorMessage(budgetResult.reason, "Budget summary is unavailable."));
      if (reservationResult.status === "fulfilled") setReservations(reservationResult.value);
      else setReservationError(getApiErrorMessage(reservationResult.reason, "Reservations could not be loaded."));
      if (usageResult.status === "fulfilled") setUsage(usageResult.value);
      else setUsageError(getApiErrorMessage(usageResult.reason, "Usage records could not be loaded."));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [appliedRange, appliedStatus, reservationPage, usagePage]);

  const blockedAttempts = usage?.items?.filter((item) => item.outcome === "BLOCKED") || [];

  return (
    <div>
      <header className="mb-6">
        <h1 className="text-3xl font-bold tracking-tight text-slate-950">AI budget monitoring</h1>
        <p className="mt-2 text-sm text-slate-600">Backend budget counters are authoritative. Recorded usage estimates are not actual vendor charges.</p>
      </header>
      <AdminOperationsNav />

      <form
        className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4"
        onSubmit={(event) => {
          event.preventDefault();
          setAppliedRange({ ...range });
          setAppliedStatus(status);
          setReservationPage(1);
          setUsagePage(1);
        }}
      >
        <label className="text-sm font-medium text-slate-700">Reservation status
          <select value={status} onChange={(event) => setStatus(event.target.value)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2">
            <option value="">All statuses</option>
            {reservationStatuses.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">From (UTC)
          <input type="date" required value={range.from} onChange={(event) => setRange({ ...range, from: event.target.value })} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <label className="text-sm font-medium text-slate-700">To (UTC)
          <input type="date" required value={range.to} onChange={(event) => setRange({ ...range, to: event.target.value })} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2" />
        </label>
        <button className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white">Apply filters</button>
      </form>

      {budgetError ? <div role="alert" className="mb-4 rounded-lg bg-rose-50 p-4 text-sm text-rose-700"><p>{budgetError}</p><RetryButton /></div> : null}
      {loading && !budget && !reservations && !usage ? (
        <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600">Loading budget and usage records…</p>
      ) : null}
      {!loading && !budget && !reservations && !usage && !budgetError && !reservationError && !usageError ? (
        <LoadState loading={false} error="" empty />
      ) : null}

      {budget ? (
        budget.configured ? (
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold text-slate-950">Configured budget period · {budget.periodKey}</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {timestamp(budget.periodStart)} – {timestamp(budget.periodEnd)} · {budget.currency}
                </p>
              </div>
              <p className="text-xs text-slate-500">Warning threshold: {formatCurrencyMinorUnits(budget.warningThresholdMinorUnits, budget.currency)}</p>
            </div>
            <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div><dt className="text-xs text-slate-500">Limit</dt><dd className="mt-1 text-lg font-semibold">{formatCurrencyMinorUnits(budget.limitMinorUnits, budget.currency)}</dd></div>
              <div><dt className="text-xs text-slate-500">Committed / consumed</dt><dd className="mt-1 text-lg font-semibold">{formatCurrencyMinorUnits(budget.committedMinorUnits, budget.currency)}</dd></div>
              <div><dt className="text-xs text-slate-500">Reserved</dt><dd className="mt-1 text-lg font-semibold">{formatCurrencyMinorUnits(budget.reservedMinorUnits, budget.currency)}</dd><span className="text-xs text-slate-500">{budget.activeReservationCount} active reservations</span></div>
              <div><dt className="text-xs text-slate-500">Remaining</dt><dd className="mt-1 text-lg font-semibold">{formatCurrencyMinorUnits(budget.remainingMinorUnits, budget.currency)}</dd></div>
            </dl>
          </section>
        ) : (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
            A budget limit is not configured. No budget amount is estimated by this page.
          </p>
        )
      ) : null}

      <section className="mt-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-950">Recent reservation accounting</h2>
            <p className="mt-1 text-xs text-slate-500">Reserved, committed, and released figures come from persisted reservation records.</p>
          </div>
          <p className="text-sm text-slate-600">Blocked attempts in this usage page: {blockedAttempts.length}</p>
        </div>
        {reservationError ? <div role="alert" className="mt-3 text-sm text-rose-700"><p>{reservationError}</p><RetryButton /></div> : null}
        {Array.isArray(reservations?.items) && reservations.items.length ? (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2">Task / route</th><th>Status</th><th>Reserved</th><th>Committed</th><th>Released</th><th>Created</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {reservations.items.map((item) => (
                    <tr key={item.providerAttemptId}>
                      <td className="py-3">{item.taskType}<span className="block text-xs text-slate-500">{item.routeRole || "Role unavailable"} · {item.provider} / {item.modelIdentifier}</span></td>
                      <td><StatusBadge status={item.status} /></td>
                      <td>{formatCurrencyMinorUnits(item.estimatedCostMinorUnits, item.currency)}</td>
                      <td>{formatCurrencyMinorUnits(item.committedMinorUnits, item.currency)}</td>
                      <td>{formatCurrencyMinorUnits(item.releasedMinorUnits, item.currency)}</td>
                      <td>{timestamp(item.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4"><PagePagination pagination={reservations.pagination} onPageChange={setReservationPage} /></div>
          </>
        ) : !reservationError ? <p className="mt-3 text-sm text-slate-500">No reservations were recorded for this period.</p> : null}
      </section>

      <section className="mt-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-semibold text-slate-950">Provider usage records</h2>
        <p className="mt-1 text-xs text-slate-500">Usage-derived values use configured prices and reported tokens; they are not actual provider billing data.</p>
        {usageError ? <div role="alert" className="mt-3 text-sm text-rose-700"><p>{usageError}</p><RetryButton /></div> : null}
        {Array.isArray(usage?.items) && usage.items.length ? (
          <>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[950px] text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate-500"><tr><th className="py-2">Provider / model</th><th>Outcome</th><th>Route / attempt</th><th>Tokens in / out</th><th>Estimate</th><th>Recorded cost</th><th>Error</th><th>Time</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {usage.items.map((item) => (
                    <tr key={item.providerAttemptId}>
                      <td className="py-3">{item.provider}<span className="block text-xs text-slate-500">{item.modelIdentifier}</span></td>
                      <td><StatusBadge status={item.outcome} /></td>
                      <td>{item.routeRole || "Role unavailable"} · {item.attemptNumber ?? "Not recorded"}</td>
                      <td>{item.inputTokens ?? "—"} / {item.outputTokens ?? "—"}</td>
                      <td>{formatCurrencyMinorUnits(item.estimatedCostMinorUnits, item.currency)}</td>
                      <td>{item.costMinorUnits === null ? "Unavailable" : formatCurrencyMinorUnits(item.costMinorUnits, item.currency)}<span className="block text-xs text-slate-500">{(item.costSource || "UNKNOWN").replaceAll("_", " ")}</span></td>
                      <td>{item.errorCategory || "None"}</td>
                      <td>{timestamp(item.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4"><PagePagination pagination={usage.pagination} onPageChange={setUsagePage} /></div>
          </>
        ) : !usageError ? <p className="mt-3 text-sm text-slate-500">No provider usage records were found for this period.</p> : null}
      </section>
    </div>
  );
}
