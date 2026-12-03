import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import LoadState from "../components/LoadState.jsx";
import PagePagination from "../components/PagePagination.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { createOrder, getOrder, listOrders, updateOrderStatus } from "../services/orderService.js";
import { listCustomers } from "../services/userService.js";
import { listProducts } from "../services/productService.js";
import { getApiErrorMessage } from "../utils/apiError.js";
import { ORDER_STATUSES } from "../utils/businessEnums.js";

const transitions = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["SHIPPED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  CANCELLED: [],
};

function OrderDetail({ order, isAdmin, onStatusChange, error, saving }) {
  const [nextStatus, setNextStatus] = useState(order.status);

  useEffect(() => setNextStatus(order.status), [order.status]);

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <Link to="/orders" className="text-sm font-semibold text-brand-700">← All orders</Link>
      <div className="mt-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-600">Order</p>
          <h1 className="mt-1 text-2xl font-bold text-slate-950">{order.orderNumber}</h1>
          <p className="mt-2 text-sm text-slate-600">Customer ID: {order.customerId}</p>
        </div>
        <StatusBadge status={order.status} />
      </div>
      <div className="mt-6 overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr><th className="py-2">Item</th><th className="py-2">Quantity</th><th className="py-2">Unit price</th><th className="py-2">Line total</th></tr>
          </thead>
          <tbody>
            {(Array.isArray(order.items) ? order.items : []).map((item) => (
              <tr key={item.productId} className="border-b border-slate-100">
                <td className="py-3 font-medium text-slate-800">{item.nameSnapshot}</td>
                <td className="py-3">{item.quantity}</td>
                <td className="py-3">{item.unitPriceMinorUnits} {order.currency}</td>
                <td className="py-3">{item.lineTotalMinorUnits} {order.currency}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="mt-5 grid gap-3 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
        <div><dt className="text-xs text-slate-500">Subtotal</dt><dd className="font-semibold">{order.subtotalMinorUnits} {order.currency}</dd></div>
        <div><dt className="text-xs text-slate-500">Tax</dt><dd className="font-semibold">{order.taxMinorUnits} {order.currency}</dd></div>
        <div><dt className="text-xs text-slate-500">Total</dt><dd className="font-semibold">{order.totalMinorUnits} {order.currency}</dd></div>
        <div><dt className="text-xs text-slate-500">Payment status</dt><dd className="font-semibold">{order.paymentStatus}</dd></div>
        <div><dt className="text-xs text-slate-500">Already refunded</dt><dd className="font-semibold">{order.refundedMinorUnits} {order.currency} minor units</dd></div>
      </dl>
      {order.paymentStatus === "PAID" || order.paymentStatus === "PARTIALLY_REFUNDED" ? (
        <Link
          to={`/refunds?orderId=${encodeURIComponent(order.id)}`}
          className="mt-5 inline-flex rounded-lg border border-brand-200 px-4 py-2 text-sm font-semibold text-brand-800 hover:bg-brand-50"
        >
          Request a refund
        </Link>
      ) : null}
      {isAdmin && transitions[order.status].length > 0 ? (
        <form className="mt-6 flex flex-wrap items-end gap-3 border-t border-slate-200 pt-5" onSubmit={(event) => { event.preventDefault(); onStatusChange(nextStatus); }}>
          <label className="text-sm font-medium text-slate-700">
            Update status
            <select value={nextStatus} onChange={(event) => setNextStatus(event.target.value)} className="mt-1 block rounded-lg border border-slate-300 px-3 py-2">
              <option value={order.status}>{order.status}</option>
              {transitions[order.status].map((status) => <option key={status} value={status}>{status}</option>)}
            </select>
          </label>
          <button disabled={saving || nextStatus === order.status} className="rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Save status</button>
        </form>
      ) : null}
      {error ? <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
    </section>
  );
}

function AdminOrderForm({ onCreated }) {
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [customerId, setCustomerId] = useState("");
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      listCustomers({ page: 1, limit: 100, isActive: "true" }),
      listProducts({ page: 1, limit: 100, status: "ACTIVE" }),
    ])
      .then(([customerResult, productResult]) => {
        if (!active) return;
        setCustomers(Array.isArray(customerResult?.items) ? customerResult.items : []);
        setProducts(Array.isArray(productResult?.items) ? productResult.items : []);
      })
      .catch((requestError) => {
        if (active) {
          setError(getApiErrorMessage(requestError, "Order options could not be loaded."));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const parsedQuantity = Number(quantity);
    if (!Number.isSafeInteger(parsedQuantity) || parsedQuantity < 1) {
      setError("Enter a positive whole quantity.");
      setSaving(false);
      return;
    }
    try {
      const created = await createOrder({
        customerId,
        items: [{ productId, quantity: parsedQuantity }],
        idempotencyKey: globalThis.crypto.randomUUID(),
      });
      setCustomerId("");
      setProductId("");
      setQuantity("1");
      onCreated(created);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "The order could not be created."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="mb-6 grid gap-4 rounded-xl border border-slate-200 bg-white p-5 sm:grid-cols-3">
      <h2 className="text-lg font-semibold sm:col-span-3">Create order</h2>
      {loading ? <p role="status" className="text-sm text-slate-600 sm:col-span-3">Loading order options…</p> : null}
      {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 sm:col-span-3">{error}</p> : null}
      <label className="text-sm font-medium text-slate-700">
        Customer
        <select required value={customerId} onChange={(event) => setCustomerId(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2">
          <option value="">Select customer</option>
          {customers.map((customer) => (
            <option key={customer.id} value={customer.id}>{customer.name} · {customer.email}</option>
          ))}
        </select>
      </label>
      <label className="text-sm font-medium text-slate-700">
        Product
        <select required value={productId} onChange={(event) => setProductId(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2">
          <option value="">Select product</option>
          {products.map((product) => (
            <option key={product.id} value={product.id}>{product.name} · {product.stockQuantity} in stock</option>
          ))}
        </select>
      </label>
      <label className="text-sm font-medium text-slate-700">
        Quantity
        <input required type="number" min="1" step="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2" />
      </label>
      <button disabled={loading || saving || customers.length === 0 || products.length === 0} className="w-fit rounded-lg bg-brand-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 sm:col-span-3">
        {saving ? "Creating…" : "Create order"}
      </button>
    </form>
  );
}

export default function OrdersPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [result, setResult] = useState(null);
  const [order, setOrder] = useState(null);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const load = id ? getOrder(id) : listOrders({ page, limit: 10, ...(status ? { status } : {}) });

    load
      .then((data) => {
        if (active) {
          if (id) setOrder(data);
          else setResult(data);
        }
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "Orders could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [id, page, status, refresh]);

  async function changeStatus(nextStatus) {
    setSaving(true);
    setError("");
    try {
      setOrder(await updateOrderStatus(id, nextStatus));
      setRefresh((value) => value + 1);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, "The order status could not be updated."));
    } finally {
      setSaving(false);
    }
  }

  if (id) {
    return (
      <div>
        <div className="mb-6"><p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Order management</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Order detail</h1></div>
        <LoadState loading={loading} error={error && !order ? error : ""} empty={!order}>
          {order ? <OrderDetail order={order} isAdmin={user.role === "ADMIN"} onStatusChange={changeStatus} error={error} saving={saving} /> : null}
        </LoadState>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-6"><p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Operations</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Orders</h1><p className="mt-2 text-sm text-slate-600">Results are scoped to your role and assignments.</p></div>
      {user.role === "ADMIN" ? (
        <AdminOrderForm
          onCreated={(created) => {
            setNotice(`Order ${created.orderNumber} was created.`);
            setRefresh((value) => value + 1);
          }}
        />
      ) : null}
      {notice ? <p role="status" className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p> : null}
      <div className="mb-4 flex justify-end">
        <select aria-label="Filter orders by status" value={status} onChange={(event) => { setPage(1); setStatus(event.target.value); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <LoadState loading={loading} error={error} empty={!result || !Array.isArray(result.items) || result.items.length === 0}>
        {() => (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="divide-y divide-slate-100">
            {(Array.isArray(result?.items) ? result.items : []).map((item) => (
              <Link key={item.id} to={`/orders/${item.id}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-slate-50">
                <div><p className="font-semibold text-slate-900">{item.orderNumber}</p><p className="mt-1 text-xs text-slate-500">{Array.isArray(item.items) ? item.items.length : 0} items · {item.createdAt ? new Date(item.createdAt).toLocaleDateString() : "Date unavailable"}</p></div>
                <div className="flex items-center gap-4"><span className="text-sm font-semibold text-slate-800">{item.totalMinorUnits} {item.currency}</span><StatusBadge status={item.status} /></div>
              </Link>
            ))}
          </div>
          <PagePagination pagination={result?.pagination} onPageChange={setPage} />
        </div>
        )}
      </LoadState>
    </div>
  );
}
