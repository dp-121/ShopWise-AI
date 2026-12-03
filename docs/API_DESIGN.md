# SHOPWISE AI - REST API Design

## 1. Conventions

- Base path: `/api/v1`
- Authentication: `Authorization: Bearer <jwt>`
- JSON body unless multipart is specified.
- Zod validates every request body and route parameter.
- Public API errors return safe messages; details and stack traces remain server-side/audited.
- Mutations use idempotency keys where sensitive or retry-prone.
- Authorization occurs in middleware and in domain services before data access.
- Fixed-window request limits are process-local and keyed by Express client IP: `/auth/register` and `/auth/login` share 10 requests per 15 minutes; complaint classification and invoice analysis allow 100 per 15 minutes; invoice upload allows 60 per 15 minutes. A rejected request returns `429 RATE_LIMITED` and `Retry-After`. When the in-memory client-key cap is reached, new keys receive `503 RATE_LIMIT_CAPACITY`. Limits are per running process, not distributed. Express proxy trust is not enabled, so deployments behind a proxy must configure trusted proxy addresses before relying on forwarded client IPs.

## 2. Authentication

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| POST | `/auth/register` | Public | Create CUSTOMER account; hash password; never accept role from request |
| POST | `/auth/login` | Public | Verify bcrypt hash and issue JWT |
| POST | `/auth/logout` | Authenticated | Return success; optional denylist if refresh/session controls are added |
| GET | `/auth/me` | Authenticated | Current profile |

## 3. Users and Dashboard

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| GET | `/users` | ADMIN | Paginated customer list |
| GET | `/users/:id` | ADMIN or own | Profile and permitted history |
| GET | `/dashboard` | ADMIN | Global operations metrics |
| GET | `/dashboard/me` | CUSTOMER/SUPPORT_AGENT | Role-filtered metrics |

Dashboard aggregates: order counts, customer count, pending complaints/refunds, approved/rejected refunds, recent activity, and AI usage summary.

## 4. Products

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| GET | `/products` | Authenticated | Paginated/public catalog |
| POST | `/products` | ADMIN | Create product |
| PUT | `/products/:id` | ADMIN | Update product |
| DELETE | `/products/:id` | ADMIN | Soft archive unless no order dependencies exist |

`GET` may allow customer catalog access. Mutations require Zod validation and audit records.

## 5. Orders

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| POST | `/orders` | ADMIN | Create order, calculate totals, snapshot items |
| GET | `/orders` | Role-scoped | ADMIN all, support permitted, customer own |
| GET | `/orders/:id` | Role/ownership | Return only authorized order |
| PATCH | `/orders/:id/status` | ADMIN | Update order status |

The order detail endpoint must compare `customerId` and authorized support assignment. Never use a broad query after retrieving and leaking a denied document.

## 6. Complaints

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| POST | `/complaints` | CUSTOMER/ADMIN/SUPPORT_AGENT | Submit complaint; customer ownership is forced server-side |
| GET | `/complaints` | Role-scoped | Own/assigned/all |
| GET | `/complaints/:id` | Role/ownership | Complaint detail and AI history |
| PATCH | `/complaints/:id/status` | ADMIN/SUPPORT_AGENT if permitted | Update status |
| POST | `/complaints/:id/classify` | ADMIN/SUPPORT_AGENT if permitted | Start bounded AI classification |

`POST /complaints/:id/classify` requires authentication and accepts no request fields (an omitted body or `{}` is accepted); the client cannot supply category, severity, customer/order facts, prompt text, or model selection. ADMIN may classify any existing complaint. SUPPORT_AGENT may classify only an assigned complaint. CUSTOMER receives `403 FORBIDDEN`; inaccessible or nonexistent complaints receive the safe `404 COMPLAINT_NOT_FOUND`.

Before any provider call, the service verifies that a supplied order exists and belongs to the complaint customer. A missing order produces `404 ORDER_NOT_FOUND`; a mismatched order produces a safe `403 FORBIDDEN`. No order lookup is performed when `orderId` is absent, and the classifier records `orderId` as a missing clarification field. Only order status, payment status, date, bounded item names/quantities, total, and currency are sent to the model.

The strict classification output contains `category`, `severity`, `missingFields`, `confidence`, `reason`, `requiresHumanReview`, and `evidence`. A result returns `200` with `workflowId`, final workflow `status`, primary classification, optional verifier result, agreement, and safe error category when present. `NEEDS_REVIEW` preserves available validated results and does not change complaint category, severity, or status. Category/severity are applied only for a valid result accepted by the configured verification/review policy. The complaint detail response exposes persisted classification workflow summaries to ADMIN and SUPPORT_AGENT only.

Each workflow records prompt version `complaint-classification.v1`. The supported route task is `COMPLAINT_CLASSIFICATION`, configured with the existing primary, optional different-provider verifier, ordered fallbacks, timeout/retry/repair bounds, output-token limit, and verified pricing. Missing or invalid route/pricing configuration fails safely. Each provider attempt uses the existing independent budget reservation, usage, and audit pipeline.

## 7. Invoices

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| POST | `/invoices` | CUSTOMER/ADMIN/SUPPORT_AGENT | Multipart upload using `file`, with optional `orderId`; ADMIN must supply `customerId` |
| GET | `/invoices` | Role-scoped | Paginated invoice metadata list |
| GET | `/invoices/:id` | Role/ownership | Invoice metadata, structured extraction, parser/validation status, and authorized extraction history |
| PATCH | `/invoices/:id/order` | ADMIN or owning CUSTOMER | Associate an unlinked invoice with a verified order; SUPPORT_AGENT receives `403 FORBIDDEN` |
| POST | `/invoices/:id/analyze` | ADMIN, owning CUSTOMER, or currently assigned SUPPORT_AGENT | Run or reuse a configured, budgeted invoice extraction workflow |
| POST | `/invoices/:id/clarify` | ADMIN/SUPPORT_AGENT or owner (planned) | Future missing-field clarification |

Multipart upload fields must precede the file part. Customers are assigned as owner from their authenticated identity; a supplied order must belong to them. ADMIN uploads require an existing CUSTOMER `customerId`, and a supplied order must belong to that customer. SUPPORT_AGENT uploads require an order currently assigned to that agent and cannot create or access unlinked invoices. Support agents cannot associate invoices, even when they can view an invoice linked to an assigned order. Customers and admins may upload without an order; the upload is retained with `orderId: null`, missing order information, and `NEEDS_CLARIFICATION`. An authorized customer or admin may later associate it with an existing verified order; customer ownership is enforced.

Uploads have a configurable size limit, MIME and file-signature checks, bounded PDF/text parser metadata, and customer-scoped SHA-256 duplicate detection. PDF text parsing uses the verified `pdf-parse` `first` page-range option and defaults to the first 10 pages; `INVOICE_MAX_PDF_PAGES` is configurable from 1 to 100. This bounds page text processing but does not prevent loading the full source PDF. Duplicate uploads are rejected with `INVOICE_DUPLICATE`; a prior invoice identifier is returned only when the caller can access it. The API does not expose raw files, storage keys, hashes, or extracted document text.

If deleting a rejected or unpersisted upload fails, the request returns `503 UPLOAD_CLEANUP_FAILED` instead of implying cleanup succeeded; logs contain only the request ID and a fixed failure category. The file remains private in the configured upload directory, and an operator may need to remove it after resolving the filesystem problem. The application does not implement malware scanning.

`POST /invoices/:id/analyze` accepts no client-supplied invoice facts, order facts, prompt, or model selection. The service authorizes the invoice before opening its private file. A missing order is not queried and is returned as a missing clarification field. When an order is linked, CUSTOMER access requires that it belongs to the invoice customer; SUPPORT_AGENT access requires the order to remain assigned to that agent; ADMIN may analyze any invoice and mismatched customer/order ownership is flagged for review. Inaccessible invoices and orders return safe 404 responses.

Only bounded text from configured PDF pages or enabled text/CSV uploads is sent to the configured provider through the shared Gateway. Image uploads and image-only PDFs return `422 OCR_NOT_IMPLEMENTED` and do not call a provider. The strict result preserves original printed values separately from normalized ISO dates, ISO 4217 currency codes, and integer minor-unit amounts. Missing fields, contradictions, confidence, deterministic order discrepancies, and consistency issues can require `NEEDS_REVIEW` or `NEEDS_CLARIFICATION`. The invoice detail and analysis responses expose these structured results and workflow status only; raw file bytes, storage keys, hashes, raw provider responses, and source text are not returned or persisted. AI work never changes an order or payment.

## 8. Refunds

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| POST | `/refunds/request` | CUSTOMER/SUPPORT_AGENT/ADMIN | Create and deterministically evaluate a request; owner/order facts are derived server-side |
| POST | `/refunds/:id/analyze` | Role/ownership | Re-evaluate deterministic eligibility from current order/refund data; no AI call |
| GET | `/refunds` | Role-scoped | Paginated request and simulated execution history |
| GET | `/refunds/:id` | Role/ownership | Refund request detail and execution record |
| POST | `/refunds/:id/approve` | ADMIN | Revalidate, approve human review, and execute a simulated refund |
| POST | `/refunds/:id/reject` | ADMIN | Reject a case awaiting human review |

Request body requires `orderId`, positive safe-integer `requestedMinorUnits`, `reason`, and a request-creation `idempotencyKey`. The customer is always copied from the order. The create key is stored separately from the execution key. Repeating the same key and payload returns the original request; reusing it for different input is `409 IDEMPOTENCY_KEY_REUSED`. Only one active request may exist for an order; a conflicting active request returns `409 ACTIVE_REFUND_EXISTS`.

Eligibility is deterministic and uses integer minor units only. The order must have a consistent paid state and a positive remaining balance. Remaining balance is `paidMinorUnits - refundedMinorUnits`; it is cross-checked against completed simulated refund records. An unpaid, inconsistent, already-refunded, over-balance, or otherwise inconsistent request cannot be executed. The documented policy does not define allowed fulfillment statuses or a refund window, so financially valid cases receive `NEEDS_REVIEW` with `ORDER_STATUS_REQUIRES_REVIEW` and `REFUND_WINDOW_POLICY_UNCONFIGURED`; no time window or status rule is invented. No invoice or complaint evidence is required because no approved evidence policy exists. Decision fields include eligibility, decision, reason codes, approved candidate amount, remaining balance, human-review flag, policy version, and evaluation time.

Approve body requires the current `expectedStatus` and an execution `idempotencyKey`. The server binds this key on first accepted execution and copies it to the single simulated `refunds` record. Retries must reuse it; a different key is `409 IDEMPOTENCY_KEY_REUSED`. Approval re-reads the active ADMIN, request, order, payment state, refund total, and remaining amount immediately before the conditional state changes. It never trusts a client-supplied approved amount, role, customer ID, or AI decision. Successful execution updates only MongoDB records; it does not call a payment provider or transfer money. Support agents can request and view refunds for currently assigned orders but cannot approve or reject them. Standalone MongoDB uses conditional writes and compensation, not multi-document transaction guarantees.

## 9. AI Operations

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| GET | `/ai/workflows` | ADMIN | Filtered AI workflow history |
| GET | `/ai/workflows/:id` | ADMIN or relevant owner | Workflow evidence |
| GET | `/ai/usage` | ADMIN | Paginated provider-attempt usage and cost summary |
| GET | `/ai/budget` | ADMIN | Current UTC-period limit, committed/reserved amounts, and remaining budget |
| GET | `/ai/operations/summary` | ADMIN | Period workflow, usage, provider/model, and recent activity aggregates |
| GET | `/ai/operations/workflows` | ADMIN | Paginated safe workflow history |
| GET | `/ai/operations/workflows/:id` | ADMIN | Safe workflow detail, attempts, reservations, and linked audit events |
| GET | `/ai/operations/routes` | ADMIN | Effective provider/model routes and configured pricing metadata |
| GET | `/ai/operations/reservations` | ADMIN | Paginated budget reservation accounting |

All `/ai/operations/*`, `/ai/usage`, `/ai/budget`, and workflow-list operations endpoints require ADMIN authorization on the backend. The existing `/ai/workflows/:id` endpoint remains separately role-scoped: non-admin callers may read only their own workflow and invoice workflow reads additionally require current invoice authorization. Operations workflow history accepts `workflowType`, `status`, UTC `from`/`to`, `page`, and `limit`. Usage accepts `provider`, `taskType`, `outcome`, UTC `from`/`to`, `page`, and `limit`. Reservation history accepts `status`, UTC `from`/`to`, `page`, and `limit`. Date ranges require both inclusive UTC calendar dates, in ascending order.

The summary defaults to the current UTC month and aggregates persisted workflow and usage records for the selected `createdAt` period. It reports workflow status counts, token totals (unknown token attempts remain visible), configured/reserved estimates, usage-derived cost, bounded estimates, unavailable-pricing attempts, and provider/model breakdowns. Budget summary remains sourced from the backend's current budget-period counters and is not recalculated by the UI. Cost figures are estimates/accounting values, not actual vendor invoices. Currency is returned with minor-unit values.

Operations workflow detail returns lifecycle metadata, selected route role, whether primary/verification results are present, agreement, retry count, safe error categories, provider attempts, reservations, and linked audit DTOs. It deliberately omits structured result values, prompts, complaint text, invoice contents, raw provider responses, credentials, IP addresses, and user-agent values. Workflow records currently have creation and update timestamps but no separately persisted completion timestamp.

Route snapshots show the effective route source (`DATABASE` or `ENVIRONMENT`), task, provider/model, role, enabled state, recorded verification date, pricing availability/values, and configured budget currency. A recorded verification date is not a health probe; provider health is not tracked. A missing or invalid configuration is reported as unavailable rather than replaced with assumed provider, price, or health data. Route and budget mutation APIs are not provided.

## 10. Audit

| Method | Endpoint | Role | Responsibility |
|---|---|---|---|
| GET | `/audit` | ADMIN | Paginated audit events |
| GET | `/audit/entity/:type/:id` | ADMIN | Paginated audit events for a supported entity |

Both audit endpoints are read-only and ADMIN-only. Filters are `actorId`, `action`, `entityType`, `outcome`, UTC `from`/`to`, `page`, and `limit`; the entity endpoint fixes `entityType` and `entityId` from its path. Responses include timestamp, actor ID/role, action, entity type/ID, outcome, request ID, and a scalar allowlist of safe metadata fields. Audit DTOs omit before/after summaries, IP addresses, user agents, raw complaint/invoice data, prompts, credentials, and unrestricted metadata. No create, update, or delete API is exposed.

## 11. Common Query Parameters

Search/list endpoints support `page`, `limit`, `sortBy`, `sortOrder`, and relevant filters. Limit is capped (for example 100) and defaulted server-side. Text search is capped and indexed.

## 12. Response Examples

### Success

```json
{
  "success": true,
  "data": {
    "status": "NEEDS_REVIEW",
    "workflowId": "..."
  },
  "requestId": "..."
}
```

### Validation Failure

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "One or more fields are missing or invalid.",
    "details": []
  },
  "requestId": "..."
}
```

### Forbidden

```json
{
  "success": false,
  "error": {
    "code": "FORBIDDEN",
    "message": "You are not authorized to perform this action.",
    "details": []
  },
  "requestId": "..."
}
```
