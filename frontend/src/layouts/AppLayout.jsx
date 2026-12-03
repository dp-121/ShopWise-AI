import { NavLink, Outlet } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../context/AuthContext.jsx";

export default function AppLayout() {
  const { user, logout } = useAuth();
  const [logoutNotice, setLogoutNotice] = useState("");

  const workspaceLinks = user
    ? [
        ["Workspace", "/workspace"],
        ["Products", "/products"],
        ["Orders", "/orders"],
        ["Complaints", "/complaints"],
        ["Invoices", "/invoices"],
        ["Refunds", "/refunds"],
        ["Account", "/account"],
        ...(user.role === "ADMIN"
          ? [
              ["Customers", "/customers"],
              ["AI Operations", "/ai-operations"],
              ["Audit Logs", "/audit-logs"],
            ]
          : []),
      ]
    : [];

  async function handleLogout() {
    setLogoutNotice("");

    try {
      await logout();
    } catch {
      setLogoutNotice("You were signed out locally, but the server could not confirm the request.");
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="flex h-16 items-center justify-between px-5 lg:px-7">
          <NavLink
            to="/"
            className="text-lg font-bold tracking-tight text-brand-900"
          >
            ShopWise <span className="text-brand-600">AI</span>
          </NavLink>
          <nav className="flex items-center gap-3" aria-label="Account navigation">
            {user ? (
              <>
                <span className="hidden rounded-full bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand-700 md:inline">
                  {user.role.replace("_", " ")}
                </span>
                <details className="relative lg:hidden">
                  <summary className="cursor-pointer rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700">
                    Menu
                  </summary>
                  <div className="absolute right-0 z-40 mt-2 grid min-w-48 gap-1 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
                    {workspaceLinks.map(([label, path]) => (
                      <NavLink
                        key={path}
                        to={path}
                        className="rounded-md px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        {label}
                      </NavLink>
                    ))}
                  </div>
                </details>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                >
                  Sign out
                </button>
              </>
            ) : (
              <>
                <NavLink
                  to="/login"
                  className="text-sm font-medium text-slate-700 hover:text-brand-700"
                >
                  Sign in
                </NavLink>
                <NavLink
                  to="/register"
                  className="rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-800"
                >
                  Create account
                </NavLink>
              </>
            )}
          </nav>
        </div>
      </header>
      {user ? (
        <div className="lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="hidden border-r border-slate-200 bg-white lg:block">
            <div className="sticky top-16 min-h-[calc(100vh-4rem)] px-4 py-6">
              <p className="px-3 text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">
                Navigation
              </p>
              <nav className="mt-3 space-y-1" aria-label="Workspace navigation">
                {workspaceLinks.map(([label, path]) => (
                  <NavLink
                    key={path}
                    to={path}
                    className={({ isActive }) =>
                      `block rounded-lg px-3 py-2.5 text-sm font-medium ${
                        isActive
                          ? "bg-brand-50 text-brand-700"
                          : "text-slate-600 hover:bg-slate-50 hover:text-slate-950"
                      }`
                    }
                  >
                    {label}
                  </NavLink>
                ))}
              </nav>
              <div className="mt-8 border-t border-slate-200 px-3 pt-5">
                <p className="truncate text-sm font-semibold text-slate-900">{user.name}</p>
                <p className="mt-1 truncate text-xs text-slate-500">{user.email}</p>
              </div>
            </div>
          </aside>
          <main className="min-w-0 px-5 py-8 sm:px-8 lg:py-10">
            {logoutNotice ? (
              <p role="status" className="mb-6 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
                {logoutNotice}
              </p>
            ) : null}
            <Outlet />
          </main>
        </div>
      ) : (
        <div>
          <main className="mx-auto max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
            {logoutNotice ? (
              <p role="status" className="mb-6 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-800">
                {logoutNotice}
              </p>
            ) : null}
            <Outlet />
          </main>
          <footer className="border-t border-slate-200 bg-white">
            <div className="mx-auto max-w-6xl px-5 py-5 text-sm text-slate-500 sm:px-8">
              ShopWise AI · E-commerce operations
            </div>
          </footer>
        </div>
      )}
    </div>
  );
}
