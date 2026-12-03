import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import LoadState from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import { getUser, listCustomers } from "../services/userService.js";
import { getApiErrorMessage } from "../utils/apiError.js";

export default function CustomersPage() {
  const { id } = useParams();
  const [result, setResult] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [page, setPage] = useState(1);
  const [activeFilter, setActiveFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const load = id
      ? getUser(id)
      : listCustomers({
          page,
          limit: 10,
          ...(activeFilter ? { isActive: activeFilter } : {}),
        });

    load
      .then((data) => {
        if (active) {
          if (id) setCustomer(data);
          else setResult(data);
        }
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "Customer records could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [id, page, activeFilter]);

  if (id) {
    return (
      <div>
        <Link to="/customers" className="text-sm font-semibold text-brand-700">← Customers</Link>
        <h1 className="mb-6 mt-3 text-3xl font-bold text-slate-950">Customer profile</h1>
        <LoadState loading={loading} error={error} empty={!customer}>
          {customer ? (
            <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-xl font-semibold">{customer.name}</h2>
              <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                <div><dt className="text-xs text-slate-500">Email</dt><dd className="mt-1 text-sm">{customer.email}</dd></div>
                <div><dt className="text-xs text-slate-500">Phone</dt><dd className="mt-1 text-sm">{customer.phone || "Not provided"}</dd></div>
                <div><dt className="text-xs text-slate-500">Account</dt><dd className="mt-1 text-sm">{customer.isActive ? "Active" : "Inactive"}</dd></div>
                <div><dt className="text-xs text-slate-500">Joined</dt><dd className="mt-1 text-sm">{new Date(customer.createdAt).toLocaleDateString()}</dd></div>
              </dl>
            </section>
          ) : null}
        </LoadState>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6"><p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Administration</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Customers</h1></div>
      <div className="mb-4 flex justify-end">
        <select aria-label="Filter customer accounts" value={activeFilter} onChange={(event) => { setPage(1); setActiveFilter(event.target.value); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="">All accounts</option><option value="true">Active</option><option value="false">Inactive</option>
        </select>
      </div>
      <LoadState loading={loading} error={error} empty={!result || !Array.isArray(result.items) || result.items.length === 0}>
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="divide-y divide-slate-100">
            {(Array.isArray(result?.items) ? result.items : []).map((customerItem) => (
              <Link key={customerItem.id} to={`/customers/${customerItem.id}`} className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 hover:bg-slate-50">
                <div><p className="font-semibold text-slate-900">{customerItem.name}</p><p className="mt-1 text-sm text-slate-500">{customerItem.email}</p></div>
                <span className={customerItem.isActive ? "text-sm font-medium text-emerald-700" : "text-sm font-medium text-slate-500"}>{customerItem.isActive ? "Active" : "Inactive"}</span>
              </Link>
            ))}
          </div>
          <PagePagination pagination={result?.pagination} onPageChange={setPage} />
        </div>
      </LoadState>
    </div>
  );
}
