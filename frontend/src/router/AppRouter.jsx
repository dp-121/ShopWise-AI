import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { useAuth } from "../context/AuthContext.jsx";
import AppLayout from "../layouts/AppLayout.jsx";
import AIBudgetPage from "../pages/AIBudgetPage.jsx";
import AIOperationsPage from "../pages/AIOperationsPage.jsx";
import AIProvidersPage from "../pages/AIProvidersPage.jsx";
import AIWorkflowsPage from "../pages/AIWorkflowsPage.jsx";
import AuditLogsPage from "../pages/AuditLogsPage.jsx";
import AuthenticatedHomePage from "../pages/AuthenticatedHomePage.jsx";
import AccountPage from "../pages/AccountPage.jsx";
import ComplaintsPage from "../pages/ComplaintsPage.jsx";
import CustomersPage from "../pages/CustomersPage.jsx";
import HomePage from "../pages/HomePage.jsx";
import InvoicesPage from "../pages/InvoicesPage.jsx";
import LoginPage from "../pages/LoginPage.jsx";
import NotFoundPage from "../pages/NotFoundPage.jsx";
import OrdersPage from "../pages/OrdersPage.jsx";
import ProductsPage from "../pages/ProductsPage.jsx";
import RefundsPage from "../pages/RefundsPage.jsx";
import RegisterPage from "../pages/RegisterPage.jsx";

function GuestOnlyRoute() {
  const { user, initializing } = useAuth();
  if (initializing) {
    return <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600 shadow-sm">Restoring session…</p>;
  }
  return user ? <Navigate to="/workspace" replace /> : <Outlet />;
}

function ProtectedRoute() {
  const { user, initializing } = useAuth();
  const location = useLocation();

  if (initializing) {
    return <p role="status" className="rounded-xl bg-white p-5 text-sm text-slate-600 shadow-sm">Restoring session…</p>;
  }

  return user ? (
    <Outlet />
  ) : (
    <Navigate to="/login" replace state={{ from: location }} />
  );
}

function AdminRoute() {
  const { user } = useAuth();
  return user?.role === "ADMIN" ? <Outlet /> : <Navigate to="/workspace" replace />;
}

export default function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<HomePage />} />
          <Route element={<GuestOnlyRoute />}>
            <Route path="login" element={<LoginPage />} />
            <Route path="register" element={<RegisterPage />} />
          </Route>
          <Route element={<ProtectedRoute />}>
            <Route path="workspace" element={<AuthenticatedHomePage />} />
            <Route path="account" element={<AccountPage />} />
            <Route path="products" element={<ProductsPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="orders/:id" element={<OrdersPage />} />
            <Route path="refunds" element={<RefundsPage />} />
            <Route path="complaints" element={<ComplaintsPage />} />
            <Route path="complaints/:id" element={<ComplaintsPage />} />
            <Route path="invoices" element={<InvoicesPage />} />
            <Route path="invoices/:id" element={<InvoicesPage />} />
            <Route element={<AdminRoute />}>
              <Route path="customers" element={<CustomersPage />} />
              <Route path="customers/:id" element={<CustomersPage />} />
              <Route path="ai-operations" element={<AIOperationsPage />} />
              <Route path="ai-operations/workflows" element={<AIWorkflowsPage />} />
              <Route path="ai-operations/providers" element={<AIProvidersPage />} />
              <Route path="ai-operations/budget" element={<AIBudgetPage />} />
              <Route path="audit-logs" element={<AuditLogsPage />} />
            </Route>
          </Route>
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
