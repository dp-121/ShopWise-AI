import { useEffect, useState } from "react";
import LoadState from "../components/LoadState.jsx";
import StatusBadge from "../components/StatusBadge.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { getDashboard } from "../services/dashboardService.js";
import { getApiErrorMessage } from "../utils/apiError.js";

function MetricCard({ label, value }) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-bold tracking-tight text-slate-950">{value}</p>
    </article>
  );
}

function StatusList({ title, counts }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      <ul className="mt-4 space-y-3">
        {Object.entries(counts || {}).map(([status, count]) => (
          <li key={status} className="flex items-center justify-between gap-3">
            <StatusBadge status={status} />
            <span className="text-sm font-semibold text-slate-800">{count}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function AuthenticatedHomePage() {
  const { user } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    getDashboard(user.role === "ADMIN")
      .then((result) => {
        if (active) {
          setDashboard(result);
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(getApiErrorMessage(requestError, "Dashboard data could not be loaded."));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [user.role]);

  const cards =
    user.role === "ADMIN"
      ? [
          ["Customers", dashboard?.totalCustomers],
          ["Products", dashboard?.totalProducts],
          ["Active products", dashboard?.activeProducts],
          ["Orders", dashboard?.totalOrders],
          ["Complaints", dashboard?.totalComplaints],
        ]
      : [
          ["Orders", dashboard?.totalOrders],
          ["Complaints", dashboard?.totalComplaints],
        ];

  return (
    <div>
      <div className="mb-7">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">
          Operations dashboard
        </p>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
          Welcome, {user.name}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {user.role === "ADMIN"
            ? "Global business metrics from the current data modules."
            : "Metrics are limited to records you own or are assigned to."}
        </p>
      </div>

      <LoadState loading={loading} error={error} empty={!dashboard}>
        {() => {
          const recentActivity = Array.isArray(dashboard.recentActivity)
            ? dashboard.recentActivity
            : [];
          return (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {cards.map(([label, value]) => (
                  <MetricCard key={label} label={label} value={value ?? 0} />
                ))}
              </div>
              <div className="mt-6 grid gap-5 lg:grid-cols-2">
                <StatusList title="Orders by status" counts={dashboard.ordersByStatus} />
                <StatusList title="Complaints by status" counts={dashboard.complaintsByStatus} />
              </div>
              {user.role === "ADMIN" ? (
                <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <h2 className="text-base font-semibold text-slate-900">Recent activity</h2>
                  {recentActivity.length === 0 ? (
                    <p className="mt-3 text-sm text-slate-500">No audited activity yet.</p>
                  ) : (
                    <ul className="mt-4 divide-y divide-slate-100">
                      {recentActivity.map((activity) => (
                        <li key={activity.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                          <span className="font-medium text-slate-800">
                            {(activity.action || "ACTIVITY").replaceAll("_", " ")} · {(activity.entityType || "record").toLowerCase()}
                          </span>
                          <time className="text-slate-500">
                            {activity.createdAt ? new Date(activity.createdAt).toLocaleString() : "Time unavailable"}
                          </time>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ) : null}
            </>
          );
        }}
      </LoadState>
    </div>
  );
}
