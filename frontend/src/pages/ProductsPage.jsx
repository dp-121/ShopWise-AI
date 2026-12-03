import { useCallback, useEffect, useState } from "react";
import LoadState from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import {
  archiveProduct,
  createProduct,
  listProducts,
  updateProduct,
} from "../services/productService.js";
import { getApiErrorMessage } from "../utils/apiError.js";

const emptyForm = {
  name: "",
  description: "",
  sku: "",
  priceMinorUnits: "",
  currency: "INR",
  stockQuantity: "",
  category: "",
};

function ProductEditor({ initial, onSave, onCancel, saving, error }) {
  const [form, setForm] = useState(initial || emptyForm);

  useEffect(() => {
    setForm(initial || emptyForm);
  }, [initial]);

  function update(event) {
    setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  function submit(event) {
    event.preventDefault();
    onSave({
      name: form.name,
      description: form.description,
      sku: form.sku,
      priceMinorUnits: Number(form.priceMinorUnits),
      currency: form.currency,
      stockQuantity: Number(form.stockQuantity),
      category: form.category,
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
      <h2 className="text-lg font-semibold sm:col-span-2">{initial?.id ? "Edit product" : "Create product"}</h2>
      {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 sm:col-span-2">{error}</p> : null}
      {[
        ["name", "Name", "text"],
        ["sku", "SKU", "text"],
        ["priceMinorUnits", "Price (minor units)", "number"],
        ["currency", "Currency", "text"],
        ["stockQuantity", "Stock quantity", "number"],
        ["category", "Category", "text"],
      ].map(([name, label, type]) => (
        <label key={name} className="block text-sm font-medium text-slate-700">
          {label}
          <input
            name={name}
            type={type}
            min={type === "number" ? 0 : undefined}
            step={type === "number" ? 1 : undefined}
            required
            value={form[name]}
            onChange={update}
            className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
          />
        </label>
      ))}
      <label className="block text-sm font-medium text-slate-700 sm:col-span-2">
        Description
        <textarea
          name="description"
          rows={3}
          required
          maxLength={4000}
          value={form.description}
          onChange={update}
          className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100"
        />
      </label>
      <div className="flex gap-2 sm:col-span-2">
        <button disabled={saving} className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
          {saving ? "Saving…" : "Save product"}
        </button>
        {onCancel ? <button type="button" onClick={onCancel} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">Cancel</button> : null}
      </div>
    </form>
  );
}

export default function ProductsPage() {
  const { user } = useAuth();
  const isAdmin = user.role === "ADMIN";
  const [result, setResult] = useState(null);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("ACTIVE");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null);
  const [editorVersion, setEditorVersion] = useState(0);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setResult(await listProducts({
        page,
        limit: 10,
        ...(query ? { q: query } : {}),
        ...(category ? { category } : {}),
        ...(isAdmin ? { status } : {}),
      }));
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "Products could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, [page, query, category, status, isAdmin]);

  useEffect(() => {
    void load();
  }, [load, refresh]);

  async function saveProduct(product) {
    setSaving(true);
    setFormError("");
    setNotice("");
    try {
      if (editing) {
        await updateProduct(editing.id, product);
        setNotice("Product updated.");
      } else {
        await createProduct(product);
        setNotice("Product created.");
      }
      setEditing(null);
      setEditorVersion((value) => value + 1);
      setRefresh((value) => value + 1);
    } catch (requestError) {
      setFormError(getApiErrorMessage(requestError, "The product could not be saved."));
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(product) {
    if (!window.confirm(`Archive ${product.name}?`)) {
      return;
    }
    setError("");
    setNotice("");
    try {
      await archiveProduct(product.id);
      setNotice("Product archived.");
      setRefresh((value) => value + 1);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "The product could not be archived."));
    }
  }

  return (
    <div>
      <div className="mb-6">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Catalog</p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Products</h1>
      </div>

      {isAdmin ? (
        <div className="mb-6">
          <ProductEditor
            key={`${editing?.id || "create-product"}-${editorVersion}`}
            initial={editing}
            onSave={saveProduct}
            onCancel={editing ? () => setEditing(null) : undefined}
            saving={saving}
            error={formError}
          />
        </div>
      ) : null}

      {notice ? <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p> : null}
      <section className="mb-4 flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <input
          aria-label="Search products"
          placeholder="Search name or description"
          value={query}
          onChange={(event) => {
            setPage(1);
            setQuery(event.target.value);
          }}
          className="min-w-52 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          aria-label="Filter by category"
          placeholder="Category"
          value={category}
          onChange={(event) => {
            setPage(1);
            setCategory(event.target.value);
          }}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
        {isAdmin ? (
          <select value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
            <option value="ACTIVE">Active</option>
            <option value="ARCHIVED">Archived</option>
          </select>
        ) : null}
      </section>

      <LoadState loading={loading} error={error} empty={!result || !Array.isArray(result.items) || result.items.length === 0}>
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr><th className="px-4 py-3">Product</th><th className="px-4 py-3">SKU</th><th className="px-4 py-3">Price</th><th className="px-4 py-3">Stock</th><th className="px-4 py-3">Status</th>{isAdmin ? <th className="px-4 py-3">Actions</th> : null}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(Array.isArray(result?.items) ? result.items : []).map((product) => (
                  <tr key={product.id}>
                    <td className="px-4 py-3"><p className="font-medium text-slate-900">{product.name}</p><p className="mt-1 max-w-xs truncate text-xs text-slate-500">{product.category}</p></td>
                    <td className="px-4 py-3 text-slate-600">{product.sku}</td>
                    <td className="px-4 py-3 text-slate-700">{product.priceMinorUnits} {product.currency} minor units</td>
                    <td className="px-4 py-3 text-slate-700">{product.stockQuantity}</td>
                    <td className="px-4 py-3"><StatusBadge status={product.status} /></td>
                    {isAdmin ? <td className="px-4 py-3"><div className="flex gap-2"><button type="button" onClick={() => { setEditing(product); setFormError(""); }} className="font-medium text-brand-700">Edit</button>{product.status === "ACTIVE" ? <button type="button" onClick={() => void handleArchive(product)} className="font-medium text-rose-700">Archive</button> : null}</div></td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PagePagination pagination={result?.pagination} onPageChange={setPage} />
        </div>
      </LoadState>
    </div>
  );
}
