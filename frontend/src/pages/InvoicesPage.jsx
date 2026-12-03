import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import LoadState from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import {
  analyzeInvoice,
  associateInvoiceOrder,
  getInvoice,
  listInvoices,
  uploadInvoice,
} from "../services/invoiceService.js";
import { getApiErrorMessage } from "../utils/apiError.js";

function InvoiceUploadForm({ role, onUploaded }) {
  const formRef = useRef(null);
  const [customerId, setCustomerId] = useState("");
  const [orderId, setOrderId] = useState("");
  const [file, setFile] = useState(null);
  const [progress, setProgress] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setProgress(0);
    const fields = {
      ...(role === "ADMIN" ? { customerId: customerId.trim() } : {}),
      ...(orderId.trim() ? { orderId: orderId.trim() } : {}),
    };

    try {
      const invoice = await uploadInvoice(file, fields, setProgress);
      setFile(null);
      formRef.current?.reset();
      setCustomerId("");
      setOrderId("");
      onUploaded(invoice);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "The invoice could not be uploaded."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={submit} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5">
      <div>
        <h2 className="text-lg font-semibold">Upload an invoice</h2>
        <p className="mt-1 text-sm text-slate-600">
          PDF and common image formats are accepted. Uploads are stored privately.
        </p>
      </div>
      {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      {role === "ADMIN" ? (
        <label className="text-sm font-medium text-slate-700">
          Customer ID
          <input
            required
            value={customerId}
            onChange={(event) => setCustomerId(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2"
          />
        </label>
      ) : null}
      <label className="text-sm font-medium text-slate-700">
        Order ID {role === "SUPPORT_AGENT" ? null : <span className="font-normal text-slate-500">(optional)</span>}
        <input
          required={role === "SUPPORT_AGENT"}
          value={orderId}
          onChange={(event) => setOrderId(event.target.value)}
          className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2"
        />
        {role === "CUSTOMER" ? (
          <span className="mt-1 block font-normal text-slate-500">
            Leave blank if you need help identifying the order.
          </span>
        ) : null}
      </label>
      <label className="text-sm font-medium text-slate-700">
        Invoice file
        <input
          required
          type="file"
          accept=".pdf,.png,.jpg,.jpeg,.tif,.tiff,application/pdf,image/png,image/jpeg,image/tiff"
          onChange={(event) => setFile(event.target.files?.[0] || null)}
          className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:font-semibold file:text-brand-700"
        />
      </label>
      {progress !== null ? (
        <p role="status" className="text-sm text-slate-600">
          Upload progress: {progress}%
        </p>
      ) : null}
      <button
        disabled={saving || !file}
        className="w-fit rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {saving ? "Uploading…" : "Upload invoice"}
      </button>
    </form>
  );
}

function InvoiceDetails({ invoice, canAssociate, onAssociate, onAnalyze }) {
  const [orderId, setOrderId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      await onAssociate(orderId.trim());
      setOrderId("");
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "The order could not be associated."));
    } finally {
      setSaving(false);
    }
  }

  async function analyze() {
    setAnalyzing(true);
    setAnalysisError("");
    try {
      await onAnalyze();
    } catch (requestError) {
      setAnalysisError(getApiErrorMessage(requestError, "Invoice extraction could not be completed."));
    } finally {
      setAnalyzing(false);
    }
  }

  const extractionUnavailable =
    invoice.mimeType.startsWith("image/") ||
    invoice.parserMetadata.status !== "TEXT_EXTRACTED";
  const extracted = invoice.extractedData || {};

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <Link to="/invoices" className="text-sm font-semibold text-brand-700">← All invoices</Link>
      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Invoice</p>
          <h1 className="mt-1 break-all text-2xl font-bold text-slate-950">{invoice.originalFileName}</h1>
          <p className="mt-2 text-sm text-slate-600">{invoice.mimeType} · {(invoice.fileSize / 1024).toFixed(1)} KB</p>
        </div>
        <StatusBadge status={invoice.validationStatus} />
      </div>
      <dl className="mt-6 grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
        <div><dt className="text-xs text-slate-500">Order</dt><dd className="mt-1 break-all text-sm font-medium">{invoice.orderId || "Needs clarification"}</dd></div>
        <div><dt className="text-xs text-slate-500">Document status</dt><dd className="mt-1 text-sm font-medium">{invoice.documentStatus}</dd></div>
        <div><dt className="text-xs text-slate-500">Text parsing</dt><dd className="mt-1 text-sm font-medium">{invoice.parserMetadata.status} · {invoice.parserMetadata.extractedCharacterCount} characters{invoice.parserMetadata.textTruncated ? " (truncated)" : ""}</dd></div>
        <div><dt className="text-xs text-slate-500">OCR</dt><dd className="mt-1 text-sm font-medium">{invoice.ocrStatus.replaceAll("_", " ")}</dd></div>
        <div><dt className="text-xs text-slate-500">Uploaded</dt><dd className="mt-1 text-sm font-medium">{new Date(invoice.createdAt).toLocaleString()}</dd></div>
        <div><dt className="text-xs text-slate-500">Missing information</dt><dd className="mt-1 text-sm font-medium">{Array.isArray(invoice.missingFields) && invoice.missingFields.length ? invoice.missingFields.join(", ") : "None recorded"}</dd></div>
      </dl>
      <section className="mt-6 border-t border-slate-200 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900">Invoice intelligence</h2>
            <p className="mt-1 text-sm text-slate-600">
              Extracted values are advisory and require human review when uncertain. No order or payment is changed.
            </p>
          </div>
          <button
            type="button"
            disabled={analyzing || extractionUnavailable}
            onClick={analyze}
            className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {analyzing ? "Extracting…" : "Extract invoice details"}
          </button>
        </div>
        {analyzing ? <p role="status" className="mt-3 text-sm text-slate-600">Analyzing bounded document text…</p> : null}
        {extractionUnavailable ? (
          <p className="mt-3 text-sm text-amber-800">
            {invoice.mimeType.startsWith("image/")
              ? "OCR is not implemented for image invoices."
              : "No usable parsed text is available for extraction."}
          </p>
        ) : null}
        {analysisError ? <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{analysisError}</p> : null}
        {extracted.invoiceNumber || extracted.invoiceDate?.originalValue || extracted.seller?.name ? (
          <div className="mt-4 grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
            <div><dt className="text-xs text-slate-500">Invoice number</dt><dd className="mt-1 text-sm font-medium">{extracted.invoiceNumber || "Not found"}</dd></div>
            <div><dt className="text-xs text-slate-500">Invoice date</dt><dd className="mt-1 text-sm font-medium">{extracted.invoiceDate?.originalValue || "Not found"}{extracted.invoiceDate?.isoDate ? ` (${extracted.invoiceDate.isoDate})` : ""}</dd></div>
            <div><dt className="text-xs text-slate-500">Seller</dt><dd className="mt-1 text-sm font-medium">{extracted.seller?.name || "Not found"}</dd></div>
            <div><dt className="text-xs text-slate-500">Buyer</dt><dd className="mt-1 text-sm font-medium">{extracted.buyer?.name || "Not found"}</dd></div>
            <div><dt className="text-xs text-slate-500">Currency</dt><dd className="mt-1 text-sm font-medium">{extracted.currency?.code || extracted.currency?.originalValue || "Not found"}</dd></div>
            <div><dt className="text-xs text-slate-500">Total</dt><dd className="mt-1 text-sm font-medium">{extracted.total?.originalValue || (extracted.total?.minorUnits !== null && extracted.total?.minorUnits !== undefined ? `${extracted.total.minorUnits} minor units` : "Not found")}</dd></div>
            <div className="sm:col-span-2"><dt className="text-xs text-slate-500">Review status</dt><dd className="mt-1 text-sm font-medium">{invoice.validationStatus.replaceAll("_", " ")}</dd></div>
          </div>
        ) : null}
        {Array.isArray(invoice.extractions) && invoice.extractions.length ? (
          <div className="mt-4">
            <h3 className="text-sm font-semibold text-slate-900">Extraction history</h3>
            <ul className="mt-2 grid gap-2 text-sm text-slate-700">
              {invoice.extractions.map((item) => (
                <li key={item.id} className="rounded-lg border border-slate-200 p-3">
                  {item.status.replaceAll("_", " ")} · {new Date(item.createdAt).toLocaleString()}
                  {item.errorCode ? ` · ${item.errorCode}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {Array.isArray(extracted.missingFields) && extracted.missingFields.length ? (
          <p className="mt-3 text-sm text-amber-800">Missing fields: {extracted.missingFields.join(", ")}</p>
        ) : null}
        {Array.isArray(extracted.contradictions) && extracted.contradictions.length ||
          Array.isArray(extracted.orderDiscrepancies) && extracted.orderDiscrepancies.length ||
          Array.isArray(extracted.consistencyIssues) && extracted.consistencyIssues.length ? (
          <div role="status" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Human review is required. Detected issues: {[...(extracted.contradictions || []), ...(extracted.orderDiscrepancies || []), ...(extracted.consistencyIssues || [])].map((issue) => `${issue.field}: ${issue.code}`).join(", ")}.
          </div>
        ) : null}
      </section>
      {canAssociate && !invoice.orderId ? (
        <form onSubmit={submit} className="mt-6 grid gap-3 border-t border-slate-200 pt-5">
          <h2 className="font-semibold text-slate-900">Associate a verified order</h2>
          <label className="text-sm font-medium text-slate-700">
            Order ID
            <input required value={orderId} onChange={(event) => setOrderId(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2" />
          </label>
          {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
          <button disabled={saving} className="w-fit rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            {saving ? "Associating…" : "Associate order"}
          </button>
        </form>
      ) : null}
    </section>
  );
}

export default function InvoicesPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [result, setResult] = useState(null);
  const [invoice, setInvoice] = useState(null);
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const load = id ? getInvoice(id) : listInvoices({ page, limit: 10 });
    load
      .then((data) => {
        if (active) {
          if (id) setInvoice(data);
          else setResult(data);
        }
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "Invoices could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [id, page, refresh]);

  async function handleAssociate(orderId) {
    const updated = await associateInvoiceOrder(id, orderId);
    setInvoice(updated);
    setNotice("Order associated with invoice.");
  }

  async function handleAnalyze() {
    const result = await analyzeInvoice(id);
    setInvoice(result.invoice);
    setNotice(
      result.workflow.status === "NEEDS_REVIEW"
        ? "Extraction completed and requires human review."
        : "Invoice extraction completed.",
    );
  }

  if (id) {
    return (
      <div>
        <div className="mb-6"><p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Document operations</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Invoice detail</h1></div>
        {notice ? <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p> : null}
        <LoadState loading={loading} error={error && !invoice ? error : ""} empty={!invoice}>
          {invoice ? <InvoiceDetails invoice={invoice} canAssociate={user.role !== "SUPPORT_AGENT"} onAssociate={handleAssociate} onAnalyze={handleAnalyze} /> : null}
        </LoadState>
        {error && invoice ? <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6"><p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Document operations</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Invoices</h1><p className="mt-2 text-sm text-slate-600">Unlinked uploads remain in clarification until associated with a verified order.</p></div>
      <InvoiceUploadForm
        role={user.role}
        onUploaded={(createdInvoice) => {
          setNotice(`Uploaded ${createdInvoice.originalFileName}.`);
          setRefresh((value) => value + 1);
        }}
      />
      {notice ? <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p> : null}
      <section className="mt-6">
        <LoadState loading={loading} error={error} empty={!result || !Array.isArray(result.items) || result.items.length === 0}>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <div className="divide-y divide-slate-100">
              {(Array.isArray(result?.items) ? result.items : []).map((item) => (
                <Link key={item.id} to={`/invoices/${item.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50">
                  <div><p className="font-semibold text-slate-900">{item.originalFileName}</p><p className="mt-1 text-xs text-slate-500">{item.orderId ? `Order ${item.orderId}` : "Not linked to an order"} · {new Date(item.createdAt).toLocaleDateString()}</p></div>
                  <StatusBadge status={item.validationStatus} />
                </Link>
              ))}
            </div>
            <PagePagination pagination={result?.pagination} onPageChange={setPage} />
          </div>
        </LoadState>
      </section>
    </div>
  );
}
