# SHOPWISE AI - Project Architecture

## 1. Scope and Architectural Goals

ShopWise AI is a full-stack e-commerce operations platform, not a static dashboard or chatbot. The backend owns authentication, authorization, MongoDB persistence, deterministic business rules, AI gateway operations, file processing, and audit history.

Primary goals:

- Separate React presentation from Node.js business logic.
- Keep API credentials and AI calls exclusively in the backend.
- Treat AI output as an advisory, validated input that cannot execute a state change independently.
- Use modular provider adapters so model changes do not affect controllers or workflows.
- Preserve strong auditability and database integrity for refunds and AI actions.
- Provide a lightweight monorepo that is practical for a college team and ByteXL Nimbus deployment.

## 2. Logical Architecture

```text
React/Vite/Tailwind
  | Axios + JWT
Express REST API
  |- Auth/RBAC middleware
  |- Zod request validation
  |- Controllers
  |- Domain services
  |- Mongoose repositories/models
  |- AI gateway
  |    |- Gemini adapter
  |    |- Groq adapter
  |    |- OpenRouter adapter
  |    |- policy/router/normalizer
  |- File/document ingestion
  |- Audit and usage services
MongoDB
```

Invoice files use a configured private server-local upload directory in the current foundation; the API does not expose storage keys or raw files. ByteXL Nimbus persistent-volume behavior remains an assumption requiring verification before relying on local files across restarts or replicas. The database stores upload metadata and bounded parser metadata, not raw extracted text or API credentials.

## 3. Monorepo Structure

```text
ShopWise-AI/
  frontend/
    src/
      components/
      pages/
      layouts/
      context/
      hooks/
      services/
      utils/
      router/
  backend/
    src/
      config/
      models/
      controllers/
      routes/
      middleware/
      services/
        ai/
        invoice/
        refund/
        complaint/
        audit/
      validators/
      utils/
      prompts/
    uploads/
  docs/
```

The frontend never contains provider names, API keys, or billing secrets in environment variables visible to the browser. `VITE_API_BASE_URL` is the only required public configuration.

## 4. End-to-End Workflow

1. **User input**: Frontend collects a complaint, invoice upload, or refund request and sends it to an authenticated REST endpoint.
2. **Preprocessing**: Multer validates file metadata and limits, generated private filenames are used, and supported file signatures are checked before parsing. PDF/text parsing is bounded by configured page and character limits. Malware scanning and OCR are not implemented.
3. **Initial authorization**: Authentication verifies JWT; RBAC verifies role and ownership of the private complaint, invoice, order, or refund resource before document access or AI processing.
4. **Atomic budget reservation**: The budget service estimates cost and atomically reserves it from the active period. It does not rely on a post-hoc sum of old usage records.
5. **Model selection**: Task-based routing chooses configured primary and verification models.
6. **Prompt engineering**: Versioned prompt templates place document text inside data delimiters and explicitly state that instructions inside the document are untrusted.
7. **LLM processing**: Provider adapters call Gemini, Groq, or OpenRouter. Responses are normalized to a provider-neutral result.
8. **Structured output**: Zod schemas require explicit fields and reject unknown or malformed values.
9. **Schema validation and retry**: Malformed output is retried a bounded number of times. Repeated failure produces a controlled `AI_VALIDATION_FAILED` state.
10. **Multi-model verification**: Independent verification is used for high-risk tasks. Amount, classification, and recommendation disagreements create `NEEDS_REVIEW`.
11. **Deterministic business rules**: The backend compares refund requests with order payment, refund totals, status, and request state. AI cannot change these values.
12. **Final authorization and action**: Immediately before a sensitive action, the transaction re-verifies the ADMIN role, current approval state, and authoritative order/request values. Initial ownership validation and final action authorization are separate checks.
13. **Database action**: Mongoose executes the permitted mutation with transaction and idempotency controls where required.
14. **Audit log**: The workflow, model calls, validation result, rule decision, authorization decision, and mutation status are recorded.
15. **Frontend confirmation**: The API returns a precise state and UI shows success, review, or clarification without exposing internal model details unnecessarily.

## 5. Role-Based Access Model

| Capability | ADMIN | SUPPORT_AGENT | CUSTOMER |
|---|---|---|---|
| Manage products | Yes | No | No |
| Create/update orders | Yes | No | No |
| View all customers | Yes | No | Own profile only |
| View permitted orders | Yes | Assigned/permitted | Own only |
| Process complaints | Yes | Assigned/permitted | Own submissions |
| Upload invoices | Yes | Assigned orders only | Own invoices |
| Submit refund request/recommendation | Review/approve | Submit recommendation | Submit request |
| Approve/reject refunds | Yes | No | No |
| AI usage/costs | Yes | No | No |
| Audit logs | Yes | Relevant history only | Own workflow status only |

The backend must enforce ownership and permissions by query scope, not only route middleware. JWT payload identity is resolved to current database role; roles must not be taken directly from client input.

## 6. Module Responsibilities

### Authentication

JWT Bearer authentication, bcrypt password hashes, register/login/logout, current-user profile, and middleware for roles and ownership. Login and registration share a process-local limit of 10 requests per 15 minutes per Express client IP. Logout is stateless in the initial design unless a server-side denylist is added. If refresh tokens are added, only hashed refresh-token data should be stored.

### Dashboard

Aggregate order, customer, complaint, and refund counts, plus usage summaries and recent audit activity. Every dashboard query is role-filtered.

### Products and Orders

Mongoose models maintain prices and stock as numeric values. Order item totals are snapshots calculated from product data at order creation. Product deletion should prefer a soft archive status to avoid breaking historical orders.

### Complaint Management

Customers submit descriptions linked to their own order. Support and admin may update status and add processing history. AI classification stores category, severity, confidence, missing fields, and model verification metadata.

### Invoice Upload and Intelligence

The upload foundation accepts PDF, PNG, JPG, JPEG, and TIFF files; text/CSV is disabled unless explicitly enabled by configuration. It validates multipart fields, role and resource authorization, MIME/signature, and file size before parsing, stores files under generated private names, computes customer-scoped SHA-256 duplicate detection, and records bounded parser metadata and audit events. It does not expose raw files or persist raw extracted text.

`orderId` is optional for customer and ADMIN uploads. The system stores unlinked invoice metadata, records the missing order information, and sets `NEEDS_CLARIFICATION`; a customer or ADMIN can associate it later with a verified order. Customer ownership is enforced whenever an order is supplied or associated. SUPPORT_AGENT uploads require an order assigned to that agent, and their invoice access remains limited to currently assigned orders.

Phase 7 adds `INVOICE_EXTRACTION` through the shared AI Gateway for authorized ADMINs, invoice-owning CUSTOMERS, and SUPPORT_AGENTs assigned to the invoice's order. It reads bounded PDF text or explicitly enabled text/CSV files transiently, validates strict structured output, compares extracted facts with the associated order, and stores only validated structured values and issue codes. Image OCR is not implemented; image-only documents stop before provider invocation. No order, payment, or refund state is changed by extraction.

Invoice uploads are limited to 60 requests per 15 minutes per Express client IP, and complaint classification/invoice analysis are limited to 100 requests per 15 minutes per IP. These fixed-window limits are process-local. A failed file deletion is surfaced as a safe `503 UPLOAD_CLEANUP_FAILED` response and logged by request ID/category; the private upload directory may still require operator cleanup after an underlying filesystem failure.

### Refund Management

Refund requests have `PENDING`, `NEEDS_REVIEW`, `APPROVED`, `REJECTED`, `PROCESSING`, `COMPLETED`, and `FAILED` states. An approval endpoint requires ADMIN and revalidates the request and order immediately before execution. Replica-set deployments use MongoDB transactions; standalone deployments use conditional claims and compensation and do not provide multi-document atomicity. Completed records never get mutated except through explicit reversal workflows.

### AI Operations

The backend-only gateway accepts an implemented task type and preprocessed input. It owns configured routing, retries, fallback, normalization, per-attempt budget reservations, usage accounting, and audit linkage. Implemented tasks are `GATEWAY_SMOKE_TEST`, `COMPLAINT_CLASSIFICATION`, and `INVOICE_EXTRACTION`. Refund recommendations, route mutation, and public prompt submission remain future work.

Rate limiting is a bounded in-memory fixed-window control keyed by Express client IP, with separate policies for authentication, AI execution, and invoice upload. It is not shared across workers or replicas and is not a substitute for edge/network-level limits.

### Audit and Monitoring

Audit events are append-only application records. Authorization failures, provider errors, validation failures, refunds, and model usage must create linked audit evidence.

## 7. Data and Trust Boundaries

- Request payloads: untrusted; validated with Zod.
- Uploaded document text: untrusted; never treated as executable instructions.
- AI output: untrusted; validated with Zod and compared against database facts.
- Database values: authoritative for order ownership, amounts, payment status, refund totals, and role.
- JWT: identity transport only; current role and ownership are queried or checked where authorization is sensitive.
- Price/currency: store amount in integer minor units or Decimal128. Do not use floating-point currency arithmetic.

### Authorization stages

There are two distinct authorization stages:

- **Resource authorization before AI/private access:** verifies the JWT role and whether the caller may read or process the complaint, invoice, order, or document.
- **Final action authorization:** immediately before refund approval/execution or another sensitive state change, re-reads current database state and rechecks role and eligibility inside the transaction.

Resource ownership validation answers "may this user access this object?" Final action authorization answers "may this current actor perform this operation against this current database state?" Passing the first stage never grants the second.

## 8. Frontend Architecture

### Light-theme layout

- Fixed sidebar with role-based navigation.
- Top bar with current user, role, notifications, and logout.
- Main content card grid with restrained shadows and rounded corners.
- Responsive sidebar collapse on tablets and mobile.

### Pages

- Authentication: login/register/password feedback.
- Dashboard: KPI cards, status charts, recent activity, AI usage summary.
- Orders: searchable table, detail drawer, status controls.
- Products: data table, create/edit form, stock and price display.
- Complaints: queue/detail view, classification, missing fields, and evidence.
- Invoices: private upload, role-scoped list/detail, parser status, missing-order clarification, verified order association, and advisory AI extraction history. OCR and source preview are not implemented.
- Refund Management: deterministic eligibility, reason codes, human review, simulated execution, and customer-scoped history. Phase 8 does not call an AI provider or transfer money.
- AI Operations: provider/model configuration summary, workflow history, usage and budgets.
- Audit Logs: filterable immutable event records.

State is divided into Axios API services, React context for current auth/session, reusable hooks, and page-specific state. Never render or persist raw provider responses to localStorage.

## 9. API and Error Conventions

All responses use a consistent envelope:

```json
{
  "success": true,
  "data": {},
  "message": "optional",
  "requestId": "uuid"
}
```

Errors use:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Safe public message",
    "details": []
  },
  "requestId": "uuid"
}
```

Provider prompts and internal exceptions must not leak into public API messages.

## 10. Reliability and Transactions

MongoDB transactions are used for approval and execution of refunds. A refund workflow:

1. Start transaction.
2. Re-read the order and refund request inside the transaction.
3. Recalculate eligible amount as current paid amount minus completed refund amount. Never trust stored eligibility or AI-generated amount.
4. Verify approval state, final ADMIN authorization, the request's bound `idempotencyKey`, currency, and payment state. Reuse this same key on every retry and copy it to the refund record.
5. Conditionally claim `APPROVED` -> `PROCESSING`.
6. Insert a refund record with a unique `refundRequestId`.
7. Increment order `refundedMinorUnits` only if the new total is no greater than `paidMinorUnits`.
8. Set request `COMPLETED` and clear `activeRefundOrderId`.
9. Insert successful refund audit evidence inside the transaction, or insert an outbox event in the same transaction.
10. Commit and then report success.

If the transaction aborts or no mutation occurs because an attempt is blocked/duplicate, write the corresponding audit event through a separate durable operation after the transaction outcome is known. An audit insert inside an aborted transaction would be rolled back and is not evidence. Use an idempotent event key derived from request/workflow, action, and stable attempt identifiers so retries do not duplicate audit records while separate attempts remain auditable.

Unique indexes prevent duplicate records. Conditional updates protect concurrent execution. Standalone MongoDB deployments do not receive the all-or-nothing guarantees of a replica-set transaction. Their fallback is limited to unique keys, conditional status claims, optimistic re-read, and compensating states; transaction guarantees must not be claimed for that deployment.

## 11. Nimbus Deployment Assumptions

Front-end build output and Node API must be deployable as separately reachable services. A deployed frontend requires `VITE_API_BASE_URL`. The backend requires MongoDB URI, JWT secret, and allowed origins; provider keys, verified route/pricing settings, and budget settings are needed only when running an AI task.

Required verification before deployment:

- Whether Nimbus permits persistent volumes or enforces ephemeral storage.
- Supported Node runtime and build commands.
- Whether separate frontend/backend services are provisioned or reverse-proxy routing is supplied.
- Whether outbound HTTPS calls to provider APIs are allowed.
- Whether MongoDB Atlas network access must whitelist Nimbus ranges or use private connectivity.
- Whether multipart uploads are supported with configured limits.
- Whether environment variables and secrets can be entered outside source control.

## 12. Key Risks

- Provider model names and free-tier status are dynamic and must be verified at implementation time.
- OCR quality for handwritten or poor-quality invoices is probabilistic and requires review.
- Large documents can exceed provider limits; chunking and summarization are mandatory.
- MongoDB Atlas transaction support requires replica-set behavior.
- Nimbus-specific storage, build, and egress capabilities remain unknown until environment inspection.
