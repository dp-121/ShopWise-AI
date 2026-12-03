# SHOPWISE AI - Development Roadmap

## 0. Phase 0: Architecture (Current)

Deliverables:

- Six architecture documents.
- Final folder structure proposal.
- Role and API model.
- Database and AI design.
- Mandatory test matrix.

Exit checkpoint:

- Team can explain architecture, trust boundaries, and transaction strategy.
- No application source code or dependencies are added.

## 1. Repository and Environment Foundation

Create:

- Monorepo folders.
- Frontend Vite/React/Tailwind setup.
- Backend Express/Mongoose setup.
- Shared lint/format conventions.
- Environment templates with no real secrets.
- CORS and API base URL configuration.

Dependencies are to be added only in implementation phases.

Checkpoint: frontend and backend can start locally; health endpoint works; MongoDB test connection works.

## 2. Authentication and Authorization

Implementation:

- User model and bcrypt.
- Register/login/current-user endpoints.
- JWT middleware.
- Role and ownership middleware.
- Zod auth schemas.
- Auth context and protected routes.

Checkpoint: each role receives 200 only for permitted operations; unauthorized and cross-customer probes receive 403/404; passwords are hashed.

## 3. Core Data Modules

Implementation order:

1. Product model/controller/routes.
2. Customer/order model/controller/routes.
3. Complaint model/controller/routes.
4. Dashboard aggregation.
5. Audit log service.

Checkpoint: CRUD and role-scoped list/detail operations persist in MongoDB. Audit evidence appears for mutations.

## 4. Invoice Upload Foundation

Implementation:

- Multer middleware and upload constraints.
- MIME/file size validation.
- PDF/text parser and later OCR integration.
- Chunk metadata and hash storage.
- Invoice API and React upload UI.
- Optional `orderId`; verified association endpoint for later clarification.

Checkpoint: a restricted invoice can be uploaded and safely stored with or without an order where allowed; authorized customers/admins can associate an unlinked upload with a verified order. OCR and AI extraction remain later work.

## 5. AI Gateway

Implementation:

- Adapter interface.
- Gemini, Groq, and OpenRouter adapters.
- Route configuration.
- Normalized response.
- Timeout/retry/fallback.
- Zod schemas.
- Usage and workflow persistence.
- Prompt templates.

Checkpoint: a simple test task succeeds, validates, logs tokens/estimated cost, and falls back safely.

Phase 5 delivered this foundation for the `GATEWAY_SMOKE_TEST` task. The optional live smoke test requires operator-supplied, verified provider/model configuration and current pricing. Automated tests mock provider HTTP calls. Complaint AI was added in Phase 6; Phase 7 adds invoice extraction. Refund recommendations, public arbitrary-prompt endpoints, and route mutation remain subsequent work.

## 6. Complaint AI

Implemented:

- Complaint classification prompt.
- `COMPLAINT_CLASSIFICATION` task on the shared AI Gateway with primary, optional different-provider verifier, configured fallback, retries, and budget accounting.
- Strict schema, untrusted complaint prompt section, bounded order context, missing-field detection, and human-review policy.
- ADMIN/assigned SUPPORT_AGENT API authorization, persisted workflow linkage, and safe audit events.
- Staff-only complaint detail history and classification UI.

Checkpoint: 14 focused complaint-AI integration tests pass in the isolated test database. Coverage includes authorization, missing/invalid/foreign orders, success and disagreement/review behavior, verifier/validation/provider failures, prompt injection, timeout/fallback/budget handling, audit failure linkage, and concurrent workflow references. No live provider call was made.

## 7. Invoice Intelligence

Implemented:

- Configured, bounded PDF and enabled text/CSV extraction input through `INVOICE_EXTRACTION` on the shared AI Gateway.
- Strict schema for original printed values, normalized date/currency/minor-unit amounts, parties, line items, missing fields, contradictions, confidence, review flag, and section evidence.
- Deterministic invoice/order/customer comparisons and consistency checks; review/clarification state persistence.
- Invoice-scoped authorization, current support-assignment checks, sequential-result reuse, workflow/usage/budget/audit linkage, and private structured-result history.
- Invoice detail loading, extraction results, missing fields, and review warnings.
- Image OCR and document chunking remain unsupported; such input is not sent to a provider, and oversized text fails safely.

Checkpoint: `backend/tests/invoiceIntelligence.test.js` exercises authorized extraction, validation, comparison, failure, budget, audit, persistence, and no-OCR behavior against the isolated test database with mocked provider HTTP. No live provider call is made.

## 8. Deterministic Refund Engine

Implemented:

- Customer-, assigned-support-, and ADMIN-scoped refund requests, history, and deterministic re-evaluation.
- `refund-eligibility.v1` uses safe integer minor units, authoritative order payment/refund fields, and completed simulated refund totals.
- Active-request and request/execution idempotency indexes; conditional review/execution state changes; fresh execution-time eligibility and authorization checks.
- ADMIN human review/rejection and database-only simulated execution; audit events for request, denial, evaluation, review, execution, failure, and recovery.
- Replica-set transaction path and standalone conditional-write compensation path; standalone operation is not claimed to be atomic.
- Refund UI with request/history, reason codes, review controls, execution status, and a clear no-money-transfer disclaimer.
- No refund AI task/provider calls. Unspecified order-status and refund-window rules require human review rather than guessed thresholds.

Checkpoint: `backend/tests/refunds.test.js` contains 33 focused tests against the isolated test database. Refunds never exceed current paid-minus-completed-refunded balance; repeated/concurrent execution creates at most one simulated record; no real payment provider is invoked. Paid balances are seeded in tests because payment settlement is not implemented.

## 9. AI Operations and Audit UI

Implemented:

- ADMIN-only, read-only operations APIs for UTC-period workflow/usage summaries, filtered and paginated workflow history/details, effective route snapshots, reservation history, and audit history.
- Administrator pages for AI Operations overview, Workflow Explorer, Provider and Model Monitoring, Budget Monitoring, and Audit Logs; navigation is role-gated in the frontend and every data endpoint enforces ADMIN authorization in the backend.
- Workflow detail exposes lifecycle and provider attempt/reservation metadata, verification status, and safe linked audit events while omitting structured results, prompts, complaint/invoice contents, raw provider responses, credentials, IP addresses, and user agents.
- Cost values are sourced from persisted usage and configured pricing and are presented as estimates, not actual provider invoices. Budget totals are read from backend accounting. Configured route verification timestamps are not provider health checks; provider health is not tracked.
- Audit reads use safe metadata allowlists; the existing audit model and API remain append-only/read-only.
- Optional primary/verifier/fallback role and attempt-number attribution on new provider usage and reservation records; historical records remain compatible.

Checkpoint: `backend/tests/aiOperations.test.js` contains 12 focused integration tests using the isolated test database and making no live provider calls. The full backend suite verifies complaint, invoice, refund, and Gateway regression behavior. `npm run check` includes Phase 9 backend syntax checks and the frontend production build. No frontend test runner is currently configured.

## 10. Security and Reliability Hardening

Implemented in the current hardening pass:

- Helmet, CORS allowlist, JSON request size limit, centralized safe errors, strict request validation, signed JWT issuer/audience checks, and database-authoritative role checks.
- Process-local fixed-window limits: 10 authentication requests/15 minutes/IP, 100 AI executions/15 minutes/IP, and 60 invoice uploads/15 minutes/IP. These are not distributed limits and require edge-level throttling for multi-process deployments.
- Upload extension/MIME/signature checks, bounded file/parser sizes, private generated filenames, and explicit `503 UPLOAD_CLEANUP_FAILED` on deletion failure. Malware scanning is not implemented.
- Existing retry/timeouts and replica-set transaction plus standalone conditional-write/compensation behavior; standalone MongoDB is not claimed to be transaction-atomic.
- Focused tests for rate-limit windows/capacity, invalid JWT issuer/audience, upload cleanup failure, and oversized AI input rejection before workflow/provider invocation.

Known limitation: rate-limit state is in-memory per Node process; forwarded client addresses are not trusted by Express unless explicitly configured for a known proxy. A cleanup failure can leave a private orphan file for operator resolution.

## 11. Evaluation and UAT

The automated evaluation of the ten mandatory scenarios is recorded in `EVALUATION_TEST_PLAN.md`. Automated tests use the isolated MongoDB test database and mocked provider responses; they are not live-provider evaluations and do not complete manual UAT.

Manual role-based UAT remains pending. Record actual behavior, pass/fail, and evidence for each role before marking it complete.

No deployment preparation, deployment, live provider test, or manual UAT is performed in this phase.

## 12. Nimbus Deployment Preparation

Verification tasks:

- Confirm separate frontend/backend hosting support.
- Confirm environment secret support.
- Confirm MongoDB Atlas/transaction support.
- Confirm outbound HTTPS and multipart upload support.
- Confirm persistent or ephemeral file storage.
- Confirm build/start commands and runtime version.
- Confirm custom origin and frontend API URL settings.

Prepare only deployment configuration and documentation after the application is implemented.

## 13. Nimbus Deployment and Post-Verification

Steps:

1. Deploy MongoDB-backed configuration.
2. Deploy backend with secrets.
3. Deploy frontend with public API URL.
4. Configure CORS.
5. Verify login, role, and data operations.
6. Verify an invoice workflow.
7. Verify refund simulation.
8. Verify AI provider at least once if keys are available.
9. Verify audit and usage pages.
10. Export a deployment checklist and test evidence.
