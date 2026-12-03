import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import LoadState from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import {
  classifyComplaint,
  createComplaint,
  getComplaint,
  listComplaints,
  updateComplaintStatus,
} from "../services/complaintService.js";
import { getApiErrorMessage } from "../utils/apiError.js";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_SEVERITIES,
  COMPLAINT_STATUSES,
} from "../utils/businessEnums.js";

const complaintTransitions = {
  OPEN: ["IN_PROGRESS", "RESOLVED"],
  IN_PROGRESS: ["OPEN", "RESOLVED"],
  RESOLVED: ["IN_PROGRESS", "CLOSED"],
  CLOSED: [],
};

function ComplaintForm({ role, onCreated }) {
  const [form, setForm] = useState({
    customerId: "",
    orderId: "",
    title: "",
    description: "",
    category: "OTHER",
    severity: "LOW",
    assigneeId: "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const payload = {
      title: form.title,
      description: form.description,
      category: form.category,
      severity: form.severity,
      ...(form.orderId.trim() ? { orderId: form.orderId.trim() } : {}),
      ...(role !== "CUSTOMER" ? { customerId: form.customerId.trim() } : {}),
      ...(role === "ADMIN" && form.assigneeId.trim() ? { assigneeId: form.assigneeId.trim() } : {}),
    };

    try {
      const complaint = await createComplaint(payload);
      onCreated(complaint);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "The complaint could not be submitted."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
      <h2 className="text-lg font-semibold sm:col-span-2">Submit a complaint</h2>
      {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 sm:col-span-2">{error}</p> : null}
      {role !== "CUSTOMER" ? (
        <label className="text-sm font-medium text-slate-700 sm:col-span-2">Customer ID
          <input name="customerId" required value={form.customerId} onChange={update} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </label>
      ) : null}
      <label className="text-sm font-medium text-slate-700">Order ID <span className="font-normal text-slate-500">(optional)</span>
        <input name="orderId" value={form.orderId} onChange={update} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      </label>
      {role === "ADMIN" ? (
        <label className="text-sm font-medium text-slate-700">Support assignee ID <span className="font-normal text-slate-500">(optional)</span>
          <input name="assigneeId" value={form.assigneeId} onChange={update} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
        </label>
      ) : null}
      <label className="text-sm font-medium text-slate-700 sm:col-span-2">Title
        <input name="title" minLength={3} maxLength={160} required value={form.title} onChange={update} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      </label>
      <label className="text-sm font-medium text-slate-700">Category
        <select name="category" value={form.category} onChange={update} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
          {COMPLAINT_CATEGORIES.map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium text-slate-700">Self-reported severity
        <select name="severity" value={form.severity} onChange={update} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
          {COMPLAINT_SEVERITIES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      <label className="text-sm font-medium text-slate-700 sm:col-span-2">Description
        <textarea name="description" rows={4} minLength={10} maxLength={5000} required value={form.description} onChange={update} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
      </label>
      <button disabled={saving} className="w-fit rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-2">{saving ? "Submitting…" : "Submit complaint"}</button>
    </form>
  );
}

function ComplaintDetail({
  complaint,
  role,
  onUpdate,
  saving,
  error,
  onClassify,
  classifying,
  classificationError,
  classificationNotice,
}) {
  const isAdmin = role === "ADMIN";
  const isStaff = isAdmin || role === "SUPPORT_AGENT";
  const [status, setStatus] = useState(complaint.status);
  const [resolutionSummary, setResolutionSummary] = useState(complaint.resolutionSummary || "");
  const [assigneeId, setAssigneeId] = useState(complaint.assigneeId || "");

  useEffect(() => {
    setStatus(complaint.status);
    setResolutionSummary(complaint.resolutionSummary || "");
    setAssigneeId(complaint.assigneeId || "");
  }, [complaint]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <Link to="/complaints" className="text-sm font-semibold text-brand-700">← All complaints</Link>
      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        <div><p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Complaint</p><h1 className="mt-1 text-2xl font-bold text-slate-950">{complaint.title}</h1><p className="mt-2 text-sm text-slate-600">{complaint.category.replaceAll("_", " ")} · {complaint.severity}</p></div>
        <StatusBadge status={complaint.status} />
      </div>
      <p className="mt-6 whitespace-pre-wrap text-sm leading-7 text-slate-700">{complaint.description}</p>
      <dl className="mt-6 grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
        <div><dt className="text-xs text-slate-500">Customer ID</dt><dd className="mt-1 break-all text-sm font-medium">{complaint.customerId}</dd></div>
        <div><dt className="text-xs text-slate-500">Order ID</dt><dd className="mt-1 break-all text-sm font-medium">{complaint.orderId || "Not linked"}</dd></div>
        <div><dt className="text-xs text-slate-500">Assignee</dt><dd className="mt-1 break-all text-sm font-medium">{complaint.assigneeId || "Unassigned"}</dd></div>
        <div><dt className="text-xs text-slate-500">Created</dt><dd className="mt-1 text-sm font-medium">{new Date(complaint.createdAt).toLocaleString()}</dd></div>
      </dl>
      {isStaff ? (
        <section className="mt-6 border-t border-slate-200 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">AI classification</h2>
              <p className="mt-1 text-sm text-slate-600">Classification is advisory; review-required results do not change complaint fields.</p>
            </div>
            <button
              type="button"
              onClick={onClassify}
              disabled={classifying}
              className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {classifying ? "Classifying…" : "Classify complaint"}
            </button>
          </div>
          {classificationError ? <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{classificationError}</p> : null}
          {classificationNotice ? <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{classificationNotice}</p> : null}
          <div className="mt-4 grid gap-4">
            {(Array.isArray(complaint.aiClassifications) ? complaint.aiClassifications : []).map((workflow) => (
              <article key={workflow.id} className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">{workflow.status.replaceAll("_", " ")}</p>
                  <p className="text-xs text-slate-500">Workflow {workflow.id}</p>
                </div>
                {workflow.primaryResult ? (
                  <>
                    <p className="mt-3 text-sm font-medium text-slate-800">
                      Suggested: {workflow.primaryResult.category.replaceAll("_", " ")} · {workflow.primaryResult.severity}
                    </p>
                    <p className="mt-1 text-sm text-slate-600">
                      Confidence: {Math.round(workflow.primaryResult.confidence * 100)}%
                    </p>
                    <p className="mt-2 text-sm text-slate-700">{workflow.primaryResult.reason}</p>
                    {Array.isArray(workflow.primaryResult.missingFields) && workflow.primaryResult.missingFields.length > 0 ? (
                      <p className="mt-2 text-sm text-amber-800">
                        Clarification needed: {workflow.primaryResult.missingFields.join(", ")}
                      </p>
                    ) : null}
                    {workflow.primaryResult.requiresHumanReview || workflow.status === "NEEDS_REVIEW" ? (
                      <p className="mt-2 text-sm font-medium text-amber-800">Human review required.</p>
                    ) : null}
                    {Array.isArray(workflow.primaryResult.evidence) && workflow.primaryResult.evidence.length > 0 ? (
                      <ul className="mt-2 list-inside list-disc text-sm text-slate-600">
                        {workflow.primaryResult.evidence.map((item, index) => <li key={`${workflow.id}-evidence-${index}`}>{item}</li>)}
                      </ul>
                    ) : null}
                  </>
                ) : (
                  <p className="mt-2 text-sm text-rose-700">Classification failed ({workflow.errorCode || "AI_WORKFLOW_FAILED"}).</p>
                )}
                <p className="mt-3 text-xs text-slate-600">
                  Verification: {workflow.agreement.replaceAll("_", " ")}
                  {workflow.agreement === "NOT_REQUIRED" ? " — independent verifier was not configured; treat this as advisory." : ""}
                </p>
                {workflow.verificationResult ? (
                  <div className="mt-3 rounded-md border border-slate-200 bg-white p-3 text-sm text-slate-700">
                    <p className="font-medium">Verifier: {workflow.verificationResult.category.replaceAll("_", " ")} · {workflow.verificationResult.severity}</p>
                    <p className="mt-1">{workflow.verificationResult.reason}</p>
                  </div>
                ) : null}
                <p className="mt-2 text-xs text-slate-500">
                  {workflow.selectedRoute?.provider || "Provider unavailable"} · {workflow.promptVersion}
                </p>
              </article>
            ))}
          </div>
        </section>
      ) : null}
      {isStaff ? (
        <form className="mt-6 grid gap-4 border-t border-slate-200 pt-5" onSubmit={(event) => { event.preventDefault(); onUpdate({ status, resolutionSummary, ...(isAdmin ? { assigneeId: assigneeId.trim() || null } : {}) }); }}>
          <h2 className="font-semibold text-slate-900">Update complaint</h2>
          <label className="text-sm font-medium text-slate-700">Status
            <select value={status} onChange={(event) => setStatus(event.target.value)} className="mt-1.5 block rounded-lg border border-slate-300 px-3 py-2">
              <option value={complaint.status}>{complaint.status}</option>
              {complaintTransitions[complaint.status].map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label className="text-sm font-medium text-slate-700">Resolution summary
            <textarea rows={2} maxLength={2000} value={resolutionSummary} onChange={(event) => setResolutionSummary(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          {isAdmin ? <label className="text-sm font-medium text-slate-700">Assignee ID (blank clears assignment)
            <input value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label> : null}
          <button disabled={saving} className="w-fit rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save update"}</button>
          {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
        </form>
      ) : null}
    </section>
  );
}

export default function ComplaintsPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [result, setResult] = useState(null);
  const [complaint, setComplaint] = useState(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [formVersion, setFormVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [classifying, setClassifying] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [classificationError, setClassificationError] = useState("");
  const [classificationNotice, setClassificationNotice] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const load = id ? getComplaint(id) : listComplaints({ page, limit: 10, ...(statusFilter ? { status: statusFilter } : {}) });
    load
      .then((data) => {
        if (active) {
          if (id) setComplaint(data);
          else setResult(data);
        }
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "Complaints could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [id, page, statusFilter, refresh]);

  function handleCreated() {
    setNotice("Complaint submitted.");
    setFormVersion((value) => value + 1);
    setRefresh((value) => value + 1);
  }

  async function handleUpdate(changes) {
    setSaving(true);
    setError("");
    try {
      setComplaint(await updateComplaintStatus(id, changes));
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "The complaint could not be updated."));
    } finally {
      setSaving(false);
    }
  }

  async function handleClassify() {
    setClassifying(true);
    setClassificationError("");
    setClassificationNotice("");
    try {
      const result = await classifyComplaint(id);
      setComplaint(await getComplaint(id));
      setClassificationNotice(
        result.status === "SUCCEEDED"
          ? "Classification completed."
          : "Classification is ready for human review.",
      );
    } catch (requestError) {
      setClassificationError(
        getApiErrorMessage(requestError, "The complaint could not be classified."),
      );
      setRefresh((value) => value + 1);
    } finally {
      setClassifying(false);
    }
  }

  if (id) {
    return (
      <div>
        <div className="mb-6"><p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Customer support</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Complaint detail</h1></div>
        <LoadState loading={loading} error={error && !complaint ? error : ""} empty={!complaint}>
          {complaint ? (
            <ComplaintDetail
              complaint={complaint}
              role={user.role}
              onUpdate={handleUpdate}
              saving={saving}
              error={error}
              onClassify={handleClassify}
              classifying={classifying}
              classificationError={classificationError}
              classificationNotice={classificationNotice}
            />
          ) : null}
        </LoadState>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6"><p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Customer support</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Complaints</h1><p className="mt-2 text-sm text-slate-600">Customers see their own complaints; support sees assigned work.</p></div>
      <ComplaintForm key={formVersion} role={user.role} onCreated={handleCreated} />
      {notice ? <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p> : null}
      <section className="my-4 flex justify-end">
        <select aria-label="Filter complaints by status" value={statusFilter} onChange={(event) => { setPage(1); setStatusFilter(event.target.value); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="">All statuses</option>
          {COMPLAINT_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>
      </section>
      <LoadState loading={loading} error={error} empty={!result || !Array.isArray(result.items) || result.items.length === 0}>
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="divide-y divide-slate-100">
            {(Array.isArray(result?.items) ? result.items : []).map((item) => (
              <Link key={item.id} to={`/complaints/${item.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50">
                <div><p className="font-semibold text-slate-900">{item.title}</p><p className="mt-1 text-xs text-slate-500">{item.category.replaceAll("_", " ")} · {item.severity} · {new Date(item.createdAt).toLocaleDateString()}</p></div>
                <StatusBadge status={item.status} />
              </Link>
            ))}
          </div>
          <PagePagination pagination={result?.pagination} onPageChange={setPage} />
        </div>
      </LoadState>
    </div>
  );
}
