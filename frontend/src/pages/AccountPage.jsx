import { useEffect, useState } from "react";
import LoadState from "../components/LoadState.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { getUser } from "../services/userService.js";
import { getApiErrorMessage } from "../utils/apiError.js";

export default function AccountPage() {
  const { user } = useAuth();
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    getUser(user.id)
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, "The account profile could not be loaded."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id, refresh]);

  return (
    <div>
      <div className="mb-6">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-brand-600">Account</p>
        <h1 className="mt-2 text-3xl font-bold text-slate-950">Profile</h1>
      </div>
      {error ? (
        <button
          type="button"
          onClick={() => setRefresh((value) => value + 1)}
          className="mb-4 rounded-lg border border-slate-300 px-3 py-2 text-sm"
        >
          Retry
        </button>
      ) : null}
      <LoadState loading={loading} error={error} empty={!profile}>
        {() => (
          <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-semibold">{profile.name}</h2>
            <dl className="mt-5 grid gap-4 sm:grid-cols-2">
              <div><dt className="text-xs text-slate-500">Email</dt><dd className="mt-1 text-sm">{profile.email}</dd></div>
              <div><dt className="text-xs text-slate-500">Phone</dt><dd className="mt-1 text-sm">{profile.phone || "Not provided"}</dd></div>
              <div><dt className="text-xs text-slate-500">Role</dt><dd className="mt-1 text-sm">{profile.role}</dd></div>
              <div><dt className="text-xs text-slate-500">Account</dt><dd className="mt-1 text-sm">{profile.isActive ? "Active" : "Inactive"}</dd></div>
              <div><dt className="text-xs text-slate-500">Joined</dt><dd className="mt-1 text-sm">{profile.createdAt ? new Date(profile.createdAt).toLocaleDateString() : "Unavailable"}</dd></div>
            </dl>
            <p className="mt-5 text-sm text-slate-500">Profile editing is not implemented by the existing API.</p>
          </section>
        )}
      </LoadState>
    </div>
  );
}
