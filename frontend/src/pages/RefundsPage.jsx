import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import LoadState from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import {
  approveRefundRequest,
  createRefundRequest,
  evaluateRefundRequest,
  listRefundRequests,
  rejectRefundRequest,
} from "../services/refundService.js";
import { getApiErrorMessage } from "../utils/apiError.js";

function minorUnits(amount, currency) {
  return `${amount} ${currency} minor units`;
}

function DecisionDetails({ refundRequest }) {
  const decision = refundRequest.deterministicDecision;
  return (
    <dl className="mt-4 grid gap-3 rounded-lg bg-slate-50 p-4 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-xs text-slate-500">Requested</dt>
        <dd className="font-semibold">{minorUnits(refundRequest.requestedMinorUnits, refundRequest.currency)}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Approved amount</dt>
        <dd className="font-semibold">{minorUnits(decision.approvedAmountMinor, refundRequest.currency)}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Remaining refundable</dt>
        <dd className="font-semibold">{minorUnits(decision.remainingRefundableMinor, refundRequest.currency)}</dd>
      </div>
      <div>
        <dt className="text-xs text-slate-500">Payment at evaluation</dt>
        <dd className="font-semibold">{refundRequest.paymentStatusAtEvaluation}</dd>
      </div>
      <div className="sm:col-span-2">
        <dt className="text-xs text-slate-500">Deterministic reason codes</dt>
        <dd className="mt-1 flex flex-wrap gap-2">
          {Array.isArray(decision.reasonCodes) && decision.reasonCodes.length
            ? decision.reasonCodes.map((reasonCode) => (
                <span key={reasonCode} className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900">
                  {reasonCode}
                </span>
              ))
            : <span className="text-slate-600">None</span>}
        </dd>
      </div>
      {decision.requiresHumanReview ? (
        <div className="sm:col-span-2">
          <dt className="text-xs text-slate-500">Review</dt>
          <dd className="font-semibold text-amber-800">Human review required</dd>
        </div>
      ) : null}
    </dl>
  );
}

function RefundCard({ item, isAdmin, busyId, onEvaluate, onApprove, onReject }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">{item.requestNumber}</p>
          <h2 className="mt-1 font-semibold text-slate-900">Order {item.orderId}</h2>
          <p className="mt-1 text-xs text-slate-500">
            Submitted {new Date(item.createdAt).toLocaleString()} · {item.requestedByRole}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusBadge status={item.status} />
          {item.reviewStatus === "PENDING" ? <StatusBadge status="NEEDS_REVIEW" /> : null}
        </div>
      </div>

      <p className="mt-4 text-sm text-slate-700">{item.reason}</p>
      <DecisionDetails refundRequest={item} />

      {item.refund ? (
        <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">
          Simulated refund {item.refund.refundNumber}: {minorUnits(item.refund.amountMinorUnits, item.refund.currency)} · completed {new Date(item.refund.executedAt).toLocaleString()}
        </p>
      ) : null}

      {isAdmin && item.status === "NEEDS_REVIEW" ? (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busyId === item.id || !item.deterministicDecision.eligible}
            onClick={() => onApprove(item.id)}
            className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            Approve &amp; simulate
          </button>
          <button
            type="button"
            disabled={busyId === item.id}
            onClick={() => onReject(item.id)}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
          >
            Reject
          </button>
          <button
            type="button"
            disabled={busyId === item.id}
            onClick={() => onEvaluate(item.id)}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
          >
            Re-evaluate
          </button>
        </div>
      ) : null}
    </article>
  );
}

export default function RefundsPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [orderId, setOrderId] = useState(searchParams.get("orderId") || "");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [requestKey, setRequestKey] = useState(() => globalThis.crypto.randomUUID());
  const [result, setResult] = useState(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    setOrderId(searchParams.get("orderId") || "");
  }, [searchParams]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    listRefundRequests({ page, limit: 10 })
      .then((data) => {
        if (active) setResult(data);
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "Refund history could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [refresh, page]);

  async function submit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const requestedMinorUnits = Number(amount);
      if (!Number.isSafeInteger(requestedMinorUnits) || requestedMinorUnits <= 0) {
        throw new Error("Enter a positive whole amount in currency minor units.");
      }
      const response = await createRefundRequest({
        orderId: orderId.trim(),
        requestedMinorUnits,
        reason: reason.trim(),
        idempotencyKey: requestKey,
      });
      setNotice(
        response.reused
          ? "This request was already received; showing its existing status."
          : "Refund request submitted. Eligibility is calculated by the server and may require review.",
      );
      setAmount("");
      setReason("");
      setRequestKey(globalThis.crypto.randomUUID());
      setPage(1);
      setRefresh((value) => value + 1);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, requestError.message || "The refund request could not be submitted."));
    } finally {
      setSubmitting(false);
    }
  }

  async function performAction(id, action, successMessage) {
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(successMessage);
      setRefresh((value) => value + 1);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "The refund action could not be completed."));
    } finally {
      setBusyId("");
    }
  }

  function approve(id) {
    return performAction(
      id,
      () => approveRefundRequest(id, `refund-execution-${id}`),
      "The refund was approved and simulated in the database; no money was transferred.",
    );
  }

  function reject(id) {
    return performAction(id, () => rejectRefundRequest(id), "The refund request was rejected.");
  }

  function evaluate(id) {
    return performAction(id, () => evaluateRefundRequest(id), "Eligibility was re-evaluated using current order data.");
  }

  return (
    <div>
      <div className="mb-6">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Order operations</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-950">Refunds</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          Refunds are simulated records only. Approving a request does not contact a payment provider or transfer money. Amounts are entered as integer minor units (paise for INR).
        </p>
      </div>

      <form onSubmit={submit} className="mb-6 grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
        <h2 className="text-lg font-semibold sm:col-span-2">Request a refund</h2>
        <label className="text-sm font-medium text-slate-700">
          Order ID
          <input required value={orderId} onChange={(event) => setOrderId(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
        </label>
        <label className="text-sm font-medium text-slate-700">
          Requested amount (minor units)
          <input required type="number" min="1" step="1" value={amount} onChange={(event) => setAmount(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" />
        </label>
        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
          Reason
          <textarea required minLength={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-normal" rows={3} />
        </label>
        <button disabled={submitting} className="w-fit rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {submitting ? "Submitting…" : "Submit refund request"}
        </button>
      </form>

      {notice ? <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p> : null}
      {error ? <p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}

      <h2 className="mb-3 text-xl font-semibold text-slate-900">Refund history</h2>
      <LoadState loading={loading} error={error && !result ? error : ""} empty={!result || !Array.isArray(result.items) || result.items.length === 0}>
        {result?.items?.length ? (
          <>
            <div className="grid gap-4">
              {(Array.isArray(result?.items) ? result.items : []).map((item) => (
                <RefundCard
                  key={item.id}
                  item={item}
                  isAdmin={user.role === "ADMIN"}
                  busyId={busyId}
                  onEvaluate={evaluate}
                  onApprove={approve}
                  onReject={reject}
                />
              ))}
            </div>
            <div className="mt-4">
              <PagePagination pagination={result?.pagination} onPageChange={setPage} />
            </div>
          </>
        ) : null}
      </LoadState>
    </div>
  );
}
