export function RetryButton({ className = "" }) {
  return (
    <button
      type="button"
      onClick={() => globalThis.location?.reload()}
      className={`mt-3 rounded-lg border border-rose-300 px-3 py-2 font-medium text-rose-800 hover:bg-rose-100 ${className}`}
    >
      Retry
    </button>
  );
}

export default function LoadState({ loading, error, empty, emptyMessage = "No records found.", children }) {
  if (loading) {
    return <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600 shadow-sm">Loading…</p>;
  }

  if (error) {
    return (
      <div role="alert" className="rounded-xl bg-rose-50 p-5 text-sm text-rose-700">
        <p>{error}</p>
        <RetryButton />
      </div>
    );
  }

  if (empty) {
    return <p className="rounded-xl bg-white p-5 text-sm text-slate-600 shadow-sm">{emptyMessage}</p>;
  }

  return typeof children === "function" ? children() : children;
}
