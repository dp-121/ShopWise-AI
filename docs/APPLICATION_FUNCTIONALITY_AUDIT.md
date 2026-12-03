# ShopWise AI Application Functionality Audit

Audit date: 2026-12-03

## Scope and verification limits

Inspected the React router, layouts/navigation, all frontend page components and API services, Express route/controller/service/validator/model structure, and the existing backend tests. The app is implemented as a multi-page SPA with role checks in both the router and API. The repository has no configured browser end-to-end suite and no authenticated real ADMIN/CUSTOMER browser session was available, so real-account browser workflows and live provider calls remain unverified. MongoDB connectivity/readiness was verified against the configured application database.

## Controlled recovery findings

- This workspace does not contain a `.git` directory. `git status`, branch, commit, and diff inspection are therefore unavailable; file timestamps identify recent activity but cannot prove the exact changes made by another agent. No uncommitted work was discarded.
- The login form, AuthContext, auth service, token store, API client, `/auth/login`, response envelope, JWT creation/verification, and `/auth/me` contract align in source. Email is trimmed/lowercased by the login schema and stored lowercase by the User model. No auth implementation rewrite was warranted.
- `frontend/.env` points to `http://localhost:5000/api/v1`; `backend/.env` configures port 5000 and the matching `http://localhost:5173` CORS origin. Values containing secrets were not displayed or changed.
- The live API was initially unavailable. Once started inside the restricted sandbox, Atlas DNS resolved but outbound TCP failed; `/ready` reported `DATABASE_NOT_READY`, so login could not query users. The same configured cluster was reachable with approved network access. Restarting one backend instance with that access logged MongoDB connected; `/health` and `/ready` returned healthy/ready, and the Vite-origin CORS preflight succeeded. This was an environment/server availability failure, not a demonstrated login-code mismatch.
- A prior port-conflict recovery had stopped the process that was serving port 5000; at the start of this audit no backend listener remained. Starting the backend restored it. Running another backend while that one is active will again produce `EADDRINUSE`; only one instance should be started.
- Backend integration tests were run against the test database guarded by the test suite (`shopwise_ai_phase2_test`), not the application database. Live app verification used only GET health/readiness and a CORS preflight. No production-like user or business record was changed.
- The existing auth integration test exercised CUSTOMER registration/login, case-normalized email, `/auth/me`, invalid credentials, inactive accounts, and logout. It did not exercise an ADMIN password login. Added that regression case with an ADMIN fixture isolated to the test database; it verifies an ADMIN token and `/auth/me` role.

## Per-route implementation and verification matrix

The status is a source/API/test assessment. API integration tests are not browser tests; all authenticated page rendering remains unverified in a browser.

| Route / component | Role guard | Frontend service → endpoint | Required data / implemented behavior | Status and verification |
|---|---|---|---|---|
| `/` · `HomePage` | Public | None | Static landing content. | PARTIALLY WORKING — production build passed; no browser check. |
| `/login` · `LoginPage` | Guest-only | `authService.login` → `POST /auth/login` | Email/password; returns safe user and JWT; navigates to requested route or workspace. | PARTIALLY WORKING — customer and ADMIN API login paths pass isolated tests; real-account browser login unverified. |
| `/register` · `RegisterPage` | Guest-only | `authService.register` → `POST /auth/register` | Validated name/email/password and optional phone; creates CUSTOMER only. | WORKING AND VERIFIED — API integration test. |
| `/workspace` · `AuthenticatedHomePage` (CUSTOMER) | Protected; CUSTOMER role is scoped by API | `dashboardService.getDashboard(false)` → `GET /dashboard/me` | Own order/complaint totals, status maps, recent activity. | WORKING AND VERIFIED — dashboard and ownership API tests; browser unverified. |
| `/workspace` · `AuthenticatedHomePage` (ADMIN) | Protected; ADMIN-only API | `dashboardService.getDashboard(true)` → `GET /dashboard` | Global counts, status maps, recent audit activity. | WORKING AND VERIFIED — dashboard API tests; browser unverified. |
| `/account` · `AccountPage` | Protected | `userService.getUser` → `GET /users/:id` | Current user profile fields. | PARTIALLY WORKING — ownership API tests; profile update is NOT IMPLEMENTED. |
| `/products` · `ProductsPage` (CUSTOMER) | Protected | `productService.listProducts` → `GET /products` | Active product page, category/search filters and pagination. | PARTIALLY WORKING — API catalogue/search tests; no detail page or browser check. |
| `/products` · `ProductsPage` (ADMIN) | Protected; ADMIN mutations | `productService` → `GET/POST /products`, `PUT/DELETE /products/:id` | List, create, edit, soft-archive products. | WORKING AND VERIFIED — product API CRUD/role tests. |
| `/orders` · `OrdersPage` (CUSTOMER) | Protected; ownership enforced by API | `orderService.listOrders` → `GET /orders` | Own paginated order list. | PARTIALLY WORKING — ownership API tests; customer order placement is NOT IMPLEMENTED. |
| `/orders/:id` · `OrdersPage` (CUSTOMER) | Protected; ownership enforced by API | `orderService.getOrder` → `GET /orders/:id` | Own order details. | PARTIALLY WORKING — ownership API tests; browser unverified. |
| `/orders` · `OrdersPage` (ADMIN) | Protected; ADMIN mutations | `orderService` → `GET/POST /orders` | Paginated list and create order with customer/items. | WORKING AND VERIFIED — order API tests. |
| `/orders/:id` · `OrdersPage` (ADMIN) | Protected; ADMIN mutation | `orderService` → `GET /orders/:id`, `PATCH /orders/:id/status` | Details and permitted status transitions. | WORKING AND VERIFIED — status, pricing, inventory and authorization tests. |
| `/customers` · `CustomersPage` | AdminRoute; backend ADMIN-only | `userService.listCustomers` → `GET /users` | Paginated CUSTOMER list and active filter. | WORKING AND VERIFIED — user scope API tests. |
| `/customers/:id` · `CustomersPage` | AdminRoute; backend ADMIN or self | `userService.getUser` → `GET /users/:id` | Safe profile DTO. | WORKING AND VERIFIED — self/foreign profile API tests. |
| `/complaints` · `ComplaintsPage` | Protected; creation by allowed roles; list scope by owner/assignment/admin | `complaintService` → `GET/POST /complaints` | List/filter and submit validated complaint. | WORKING AND VERIFIED — complaint ownership and create API tests. |
| `/complaints/:id` · `ComplaintsPage` | Protected; owner/assignment/admin scope | `complaintService` → `GET /complaints/:id`, status/classify endpoints | Complaint details; permitted status updates and AI classification. | WORKING AND VERIFIED — ownership, transition and AI authorization tests. Pagination access is guarded with `result?.pagination`. |
| `/invoices` · `InvoicesPage` | Protected; owner/assignment/admin rules | `invoiceService` → `GET/POST /invoices` | Paginated invoice list and supported file upload. | WORKING AND VERIFIED — upload validation, persistence and scope API tests. |
| `/invoices/:id` · `InvoicesPage` | Protected; owner/assignment/admin rules | `invoiceService` → `GET /invoices/:id`, `POST /:id/analyze`, `PATCH /:id/order` | Invoice details, extraction and order association where permitted. | WORKING AND VERIFIED — invoice authorization/extraction/association API tests. |
| `/refunds` · `RefundsPage` (CUSTOMER) | Protected; request ownership enforced | `refundService` → `GET /refunds`, `POST /refunds/request` | Own refund history and eligible request submission. | PARTIALLY WORKING — refund API tests; execution is simulated. |
| `/refunds` · `RefundsPage` (ADMIN) | Protected; decision endpoints ADMIN-only | `refundService` → list/analyze/approve/reject refund endpoints | Review, reevaluate, simulate or reject according to deterministic policy. | PARTIALLY WORKING — refund business-rule/API tests; no payment provider settlement. |
| `/audit-logs` · `AuditLogsPage` | AdminRoute and ADMIN-only API | `aiOperationsService.listAuditEvents` → `GET /audit` | Paginated/filterable immutable audit events. | WORKING AND VERIFIED — audit API tests. |
| `/ai-operations` · `AIOperationsPage` | AdminRoute and ADMIN-only API | `aiOperationsService` → `GET /ai/operations/summary` | Persisted workflow/usage/budget summary. | WORKING AND VERIFIED — AI operations API tests. |
| `/ai-operations/workflows` · `AIWorkflowsPage` | AdminRoute and ADMIN-only API | `aiOperationsService` → `GET /ai/operations/workflows` and `GET /:id` | Filtered/paginated workflow explorer and safe details. | WORKING AND VERIFIED — workflow pagination/detail/authorization tests. |
| `/ai-operations/providers` · `AIProvidersPage` | AdminRoute and ADMIN-only API | `aiOperationsService` → `GET /ai/operations/routes` | Effective provider/model route configuration and configured pricing. | PARTIALLY WORKING — route-config API tests; live provider health is NOT IMPLEMENTED. |
| `/ai-operations/budget` · `AIBudgetPage` | AdminRoute and ADMIN-only API | `aiOperationsService` → `GET /ai/budget`, `/ai/usage`, `/ai/operations/reservations` | Budget summary, paginated usage/reservations, filters. | WORKING AND VERIFIED — budget and usage API tests. |
| `*` · `NotFoundPage` | Any | None | Unknown route recovery. | PARTIALLY WORKING — route exists; browser navigation unverified. |

The `LoadState` error view now includes retry. Retry controls were also added for independent AI budget/operations errors and workflow-detail errors. Other mutation-form errors can be retried by resubmitting the corresponding action.

## Recovery changes in this run

- `backend/tests/auth.test.js`: added a test-only ADMIN password login and `/auth/me` regression case. Its fixture is stored only in the suite's isolated test database.
- `frontend/src/components/LoadState.jsx`: extracted a reusable `RetryButton`; shared loading errors now offer Retry.
- `frontend/src/pages/AIBudgetPage.jsx`, `frontend/src/pages/AIOperationsPage.jsx`, `frontend/src/pages/AIWorkflowsPage.jsx`: added Retry controls for independent budget/usage/reservation, partial budget summary, and workflow detail request failures.
- `docs/APPLICATION_FUNCTIONALITY_AUDIT.md`: expanded the route/API/test inventory and recorded the controlled recovery findings.
- The frontend production build updates `frontend/dist` artifacts. No `.env` file or real credential was modified.

## Page inventory and status

Statuses below reflect the source/API audit and available checks, not a claim that each page was exercised in a browser.

### Shared and guest pages

| Route | Page | Access | Status | Notes |
|---|---|---|---|---|
| `/` | HomePage | Guest/public | WORKING | Static entry page. |
| `/login` | LoginPage | Guest | WORKING | Auth API integration and validation are present. |
| `/register` | RegisterPage | Guest | WORKING | Registration creates CUSTOMER accounts; staff provisioning is deliberately separate. |
| `*` | NotFoundPage | Any | WORKING | Catch-all route. |

### Customer pages

| Route | Page | Status | Notes |
|---|---|---|---|
| `/workspace` | AuthenticatedHomePage | PARTIALLY WORKING | Uses `/dashboard/me`; metrics depend on live data. |
| `/account` | AccountPage | PARTIALLY WORKING | Read-only profile; profile update endpoint/UI is not implemented. |
| `/products` | ProductsPage | PARTIALLY WORKING | Catalogue, search/category filters, and pagination exist. Product details have no dedicated route or page. |
| `/orders`, `/orders/:id` | OrdersPage | PARTIALLY WORKING | Customers can view their own orders; customer order creation is not supported by the backend (POST `/orders` is ADMIN-only). |
| `/refunds` | RefundsPage | PARTIALLY WORKING | Customer request/history is implemented; actual money movement is explicitly simulated. |
| `/complaints`, `/complaints/:id` | ComplaintsPage | WORKING | Customer ownership is enforced in service; create/list/detail are implemented. |
| `/invoices`, `/invoices/:id` | InvoicesPage | WORKING | Upload/list/detail and available extraction/association actions are present with server ownership checks. |

### Admin pages

| Route | Page | Status | Notes |
|---|---|---|---|
| `/workspace` | AuthenticatedHomePage | PARTIALLY WORKING | Admin dashboard stats and recent audit activity use `/dashboard`. |
| `/products` | ProductsPage | WORKING | Admin create/update/archive actions use product APIs. Archive is soft deletion. |
| `/orders`, `/orders/:id` | OrdersPage | WORKING | Admin order creation and permitted status transitions use order APIs. |
| `/customers`, `/customers/:id` | CustomersPage | WORKING | Read-only customer listing/detail; admin role required by list endpoint. |
| `/complaints`, `/complaints/:id` | ComplaintsPage | WORKING | Admin can list/detail/update and classify according to API permissions. |
| `/invoices`, `/invoices/:id` | InvoicesPage | WORKING | Admin invoice list/detail and analysis are permission checked. |
| `/refunds` | RefundsPage | PARTIALLY WORKING | Eligibility/review APIs exist; approval creates a simulated refund record, not a payment. |
| `/audit-logs` | AuditLogsPage | WORKING | Read-only admin audit API. |
| `/ai-operations` | AIOperationsPage | WORKING | Admin-only operations summary. |
| `/ai-operations/workflows` | AIWorkflowsPage | WORKING | Admin-only workflow list/detail with filters. |
| `/ai-operations/providers` | AIProvidersPage | PARTIALLY WORKING | Effective route configuration is displayed; live provider health is not implemented. |
| `/ai-operations/budget` | AIBudgetPage | WORKING | Persisted budget, reservation and usage reporting; estimates are not vendor billing. |

## Repairs made

- Added a Retry action to the shared `LoadState` error view. It reloads the current route so list/detail fetch failures have a recovery path without fabricating data. This covers pages that use the shared loading/error/empty-state component.

## Frontend API to backend mapping

| Frontend service | Backend endpoints | Contract/access notes |
|---|---|---|
| `authService` | `POST /auth/register`, `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` | Public signup/login; remaining calls require a valid JWT. |
| `productService` | `GET /products`, `POST /products`, `PUT /products/:id`, `DELETE /products/:id` | Authenticated catalogue; mutations are ADMIN-only; delete archives. |
| `userService` | `GET /users`, `GET /users/:id` | Customer list is ADMIN-only; profile detail enforces self/admin scope. |
| `orderService` | `POST /orders`, `GET /orders`, `GET /orders/:id`, `PATCH /orders/:id/status` | Create/status mutation ADMIN-only; reads are scoped by backend. |
| `complaintService` | `POST /complaints`, `GET /complaints`, `GET /complaints/:id`, `PATCH /complaints/:id/status`, `POST /complaints/:id/classify` | Ownership/assignment checks and role restrictions are in backend services/routes. |
| `invoiceService` | `POST /invoices`, `GET /invoices`, `GET /invoices/:id`, `PATCH /invoices/:id/order`, `POST /invoices/:id/analyze` | Multipart upload; owner/assignment rules enforced by backend. |
| `refundService` | `POST /refunds/request`, `GET /refunds`, `GET /refunds/:id`, `POST /refunds/:id/analyze`, `POST /refunds/:id/approve`, `POST /refunds/:id/reject` | Scoped request access; ADMIN-only decisions enforced by service. |
| `dashboardService` | `GET /dashboard`, `GET /dashboard/me` | ADMIN global dashboard; customer/support dashboard is scoped. |
| `aiOperationsService` | `GET /ai/operations/summary`, `/workflows`, `/workflows/:id`, `/routes`, `/reservations`, `/ai/workflows`, `/ai/usage`, `/ai/budget` | Operations endpoints are ADMIN-only; workflow detail has owner scoping for non-admin use. |
| audit event service | `GET /audit`, `GET /audit/entity/:type/:id` | ADMIN-only, paginated and read-only. |
| `healthService` | `GET /health`, `GET /ready` | Public health/readiness checks. |

The frontend API client attaches a bearer token and clears it on an unauthorized response. Successful API calls consistently read the backend `data` envelope. Query schemas and response DTOs are present for paginated endpoints.

## Implemented gaps / incomplete features

- Customer order placement: NOT IMPLEMENTED. The backend deliberately restricts order creation to ADMIN and there is no checkout/customer cart workflow. No customer control should imply otherwise.
- Product detail view: NOT IMPLEMENTED. Catalogue data is available, but there is no `/products/:id` route/detail API.
- Profile editing: NOT IMPLEMENTED. There is no profile update endpoint.
- Live AI provider health checks: NOT IMPLEMENTED. Provider/model page shows effective configuration only.
- Refund settlement: NOT IMPLEMENTED. Refund approval writes a simulated refund record and does not contact a payment provider.
- Browser-level authenticated workflows: BLOCKED for this audit because no browser test harness or real role credentials were provided.

## Checks executed

- `npm.cmd run check`: backend syntax/phase checks passed; the chained Vite build initially failed because the sandbox denied access while Vite resolved the workspace config.
- `npm.cmd test --workspace=backend -- --test-reporter=tap`: passed, 135 tests, 0 failed, 0 skipped. Coverage includes auth, role/ownership, product, order, complaint, invoice, refund, AI operations, audit, and rate limits. Tests use test-managed MongoDB data and do not verify production data.
- `npm.cmd run build --workspace=frontend` with approved elevated filesystem access: passed; Vite transformed 138 modules and built the production bundle.
- Backend syntax and phase checks (`check:backend`, `check:phase7` through `check:phase10`): all passed.
- Live readiness: `/health` returned `ok`, `/ready` returned `ready`, and CORS preflight from `http://localhost:5173` returned 204 with the configured origin.

## Remaining verification

- Exercise ADMIN and CUSTOMER browser workflows using real accounts in the user's browser. No credentials were requested or read during this audit.
- Add browser-level tests covering route refresh, expired sessions, forms, filters, and role/ownership scenarios.
- Implement the explicitly missing customer checkout, product detail, and profile update features only if they are in product scope.
