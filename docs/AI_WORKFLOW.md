# SHOPWISE AI - AI Workflow and Gateway

## 1. Core Design

AI logic is backend-controlled and encapsulated behind an `AI Gateway` service. Controllers request a task type rather than provider or model details. Provider adapters return a normalized result with usage metadata. Zod validates task-specific output before the workflow continues.

No AI output can execute a refund or update an order. AI values are advisory or analytical fields stored in workflow records.

AI execution endpoints have a process-local fixed-window limit of 100 requests per 15 minutes per Express client IP. Invoice uploads have a separate limit of 60 per 15 minutes per IP; authentication registration and login share a limit of 10 per 15 minutes. These controls are per process and do not provide distributed throttling.

### Phase 5 implementation boundary

Phase 5 provides real backend REST adapters for Gemini, Groq, and OpenRouter, route resolution, bounded retry/fallback, strict Zod output validation, workflow/usage/budget persistence, and admin-only read APIs. The local `GATEWAY_SMOKE_TEST` remains available through `npm run ai:smoke-test --workspace=backend`.

### Phase 6 implementation boundary

Phase 6 adds `COMPLAINT_CLASSIFICATION`, implemented through the shared gateway. Phase 7 adds `INVOICE_EXTRACTION` through that same execution pipeline. Phase 8 adds deterministic refund evaluation and simulated execution, without a refund AI task or provider call. Complaint and invoice outputs remain untrusted evidence and cannot decide or change refunds. OCR, arbitrary-prompt API, and route mutation remain unimplemented.

### Authorization stages

- **Pre-processing authorization:** verify JWT and role before reading a private invoice/document or starting AI processing. Re-check complaint/order/invoice ownership and support assignment through database queries.
- **Final action authorization:** immediately before refund approval or another sensitive state change, re-read the role and authoritative object inside the transaction or conditional update.

Ownership validation answers whether the caller may access the private resource. It is not permission to approve an action. ADMIN approval requires a second independent role/state check at execution time.

## 2. Providers

### Gemini adapter

- Uses the Gemini `generateContent` REST API through Node's backend `fetch`.
- Sends credentials in the `x-goog-api-key` header, never in the request URL.
- Maps response text, finish reason, and provider-reported token counts to a normalized result.

### Groq adapter

- Uses Groq's OpenAI-compatible chat-completions REST API.
- Sends credentials in the authorization header and normalizes usage metadata.

### OpenRouter adapter

- Uses OpenRouter's OpenAI-compatible chat-completions REST API.
- Supports configured model identifiers, including an optional open-weight model when verified.
- Open-weight model choice is not hard-coded until verified available.
- Provider/model availability and input/output prices are captured in configuration, not assumed.

Actual model identifiers and current prices must be checked against provider documentation/API and entered by an operator before deployment. The configured verification timestamp is operator-supplied evidence, not a live availability guarantee. API keys are optional environment settings; a missing key does not prevent the application from starting. A missing or rejected credential marks that provider unavailable in the current process and results in a controlled failure or configured fallback.

## 3. Gateway Responsibilities

- Task-based routing.
- Primary and verification model selection.
- Configurable temperature and maximum output tokens.
- Timeout per call.
- Bounded exponential-backoff retries.
- 429/rate-limit handling.
- Fallback across configured providers.
- Response normalization.
- Zod validation and bounded JSON repair/retry.
- Token usage and estimated cost accounting.
- Provider/model/error audit records.
- Bounded input size and a local smoke-test prompt.

The gateway does not own refunds or database mutations.

The route config is resolved from database `aimodelroutes` records when any exist for a task; otherwise it reads `AI_ROUTES_JSON`. Implemented task types are `GATEWAY_SMOKE_TEST`, `COMPLAINT_CLASSIFICATION`, and `INVOICE_EXTRACTION`. Each task requires an explicitly configured verified route and pricing; no model is called at server startup. Admin route mutation is deferred.

## 4. Task Schemas

Zod schemas should use `.strict()` for important object shapes. The following are required conceptual schemas:

### Complaint Classification (implemented, `complaint-classification.v1`)

```text
category: PRODUCT_QUALITY | DELIVERY | BILLING | ACCOUNT | OTHER
severity: LOW | MEDIUM | HIGH | CRITICAL
missingFields: unique array of orderId | productDetails | issueDate |
               resolutionPreference | additionalEvidence
confidence: number in [0,1]
reason: non-empty string, at most 500 characters
requiresHumanReview: boolean
evidence: at most 5 factual strings, each at most 240 characters
```

The Zod output object is strict and rejects extra fields. It contains no customer identity, authoritative order ID, refund amount, status transition, or action instruction.

### Invoice Extraction (implemented, `invoice-extraction.v1`)

```text
invoiceNumber: nullable printed value
invoiceDate: {originalValue, isoDate}; isoDate is calendar-valid YYYY-MM-DD or null
seller/buyer: {name, address, taxId}, each nullable
currency: {originalValue, code}; code is a supported ISO 4217 code or null
subtotal/tax/total: {originalValue, minorUnits}; minorUnits is a non-negative safe integer or null
lineItems: at most 100 [{description, quantity, unitPrice, lineTotal}]
orderReference: nullable printed value
missingFields: unique array of known invoice/order field names
contradictions: bounded [{field, code, values}] with no free-form explanation
confidence: number in [0,1]
requiresHumanReview: boolean
evidence: bounded [{field, section}] without text quotations
```

The input PDF/text is bounded by the configured page and extracted-character limits and by `AI_MAX_INPUT_BYTES`. It is passed transiently to the provider inside an explicitly untrusted section. It is not stored in `aiworkflows`, audit logs, or API responses. The Invoice stores only the validated structured result, derived consistency/order issue codes, and missing-field list. Sequential requests with identical bounded input and order context reuse a prior completed result; a changed document/order context produces a new workflow. The SHA-256 fingerprint is private and is not included in DTOs.

Normalized amounts are never calculated from other amounts. Deterministic checks compare supplied normalized totals, item quantities/prices, currency, buyer name, and order reference against the associated order and check invoice line/subtotal/total consistency. Any discrepancy or low confidence requires human review. Missing values are left null and reported; no value is inferred from the order.

Image and image-only PDF inputs are not sent to a provider because OCR is not implemented; the API returns `OCR_NOT_IMPLEMENTED`. The extraction route requires an authorized invoice owner/admin or a support agent currently assigned to the linked order. No AI result can mutate an order, payment, or refund.

### Refund Recommendation (not implemented)

```text
recommendation enum [FULL_REFUND, PARTIAL_REFUND, NO_REFUND, REVIEW_REQUIRED]
recommendedAmountMinor integer >= 0 optional
reasonCodes string[]
explanation string
confidence number
evidence string[]
```

This is a future advisory-only schema. Phase 8 does not call a model or persist this recommendation. The deterministic eligibility schema/state is authoritative, and client-supplied AI amounts or decisions are rejected by the strict refund request/evaluation schemas.

### Independent Verification

```text
verified boolean
correctedFields object optional
disagreements [{field, primaryValue, verificationValue, severity}]
humanReviewRequired boolean
reason string
```

## 5. Routing Policy

Each implemented task has its own operator-verified route configuration. Complaint classification uses the existing route structure:

- `primary`: provider/model
- optional `verifier`: provider/model from a different provider
- `fallback`: ordered provider/model list
- `temperature`
- `maxOutputTokens`
- `timeoutMs`
- `retryLimit`
- `repairLimit`
- verified input/output price per million tokens in currency minor units
- `safetyReserveBasisPoints`

Retry and repair limits are each capped at two. `AI_BUDGET_LIMIT_MINOR_UNITS`, `AI_BUDGET_WARNING_MINOR_UNITS`, `AI_BUDGET_CURRENCY`, and `AI_BUDGET_PERIOD` configure the initial budget. No model identifier or provider price is supplied by the code.

## 6. Complaint Workflow

This workflow is implemented in Phase 6 through `POST /api/v1/complaints/:id/classify`.

1. Authenticate ADMIN or SUPPORT_AGENT; enforce complaint query scope (all for ADMIN, assigned complaints for SUPPORT_AGENT). CUSTOMER cannot trigger classification.
2. Reject request-body fields; complaint data, category/severity values, order facts, and model selection come only from the authorized database record/configuration.
3. If an order is supplied, verify its existence and customer ownership before a provider call. Return `404 ORDER_NOT_FOUND` if absent and safe `403 FORBIDDEN` if it belongs to another customer.
4. If no order is supplied, perform no order lookup and deterministically include `orderId` in classification `missingFields`.
5. Send the untrusted complaint title/description and only minimum order metadata (status, payment status, date, up to 20 item names/quantities, total, currency) in a delimited data section. No customer/order IDs, internal paths, or assignment details are sent.
6. Create an `aiworkflows` record with type `COMPLAINT_CLASSIFICATION`, entity `COMPLAINT`, actor, request ID, `complaint-classification.v1`, and input lengths only; append its ID to `complaints.aiWorkflowIds` using `$addToSet`.
7. Use the existing configured primary, bounded repair/retry/fallback, structured validation, budget reservation, usage reconciliation, and provider-attempt audit path.
8. When configured, run an independent verifier from a different provider using the same task and complaint facts. Compare category, severity, missing fields, and evidence, not prose.
9. `AGREED` produces `SUCCEEDED` only when neither result requests review, neither confidence is below 0.75, and severity is not HIGH/CRITICAL. Otherwise preserve results and use `NEEDS_REVIEW`.
10. Category/severity and complaint missing fields are updated only for a valid result accepted by this policy. Disagreement or verifier failure preserves both results (when available), leaves complaint status/assignment unchanged, and does not overwrite existing category/severity.
11. If no verifier is configured, `agreement` is `NOT_REQUIRED`; a clear, lower-impact result may complete, while low-confidence, high-impact, or explicitly review-required results remain `NEEDS_REVIEW`. The missing verifier is displayed as a limitation.
12. Record complaint-level started/completed/needs-review/failed audit events without raw descriptions, prompts, provider output, or credentials.

The AI may not create, close, or escalate a complaint directly.

## 7. Invoice Workflow

Phase 7 implements bounded text extraction through `POST /api/v1/invoices/:id/analyze`. It does not implement OCR, chunking, invoice clarification conversations, or payment/refund actions.

1. Authenticate and query-scope the invoice before opening its private generated storage key. CUSTOMER must own it; SUPPORT_AGENT must currently be assigned to its linked order; ADMIN may access all invoices.
2. Read text from the configured first PDF pages or from enabled text/CSV uploads. Enforce the parser page/character bounds and the Gateway `AI_MAX_INPUT_BYTES` limit. Do not send images or image-only PDFs to a text provider; return `OCR_NOT_IMPLEMENTED`.
3. If an order is linked, read it only within the caller's access scope. A missing or unauthorized order stops processing. An ADMIN may inspect a stored ownership mismatch, which is marked for human review. If no order is linked, do not query one; include `orderId` in the missing fields.
4. Send only bounded document text and the minimum order comparison facts inside a delimited untrusted section. Customer names are compared locally after extraction and are not included in the provider input.
5. Run `INVOICE_EXTRACTION` through the configured Gateway route, using the existing output validation/repair, fallback, independent optional verifier, per-attempt budget reservation, usage reconciliation, workflow persistence, and provider audit pipeline.
6. Preserve printed values separately from normalized values. Validate calendar dates, supported ISO 4217 currency codes, integer minor-unit amounts, line-item quantities, unique field lists, and bounded issue/evidence shapes. Never calculate missing invoice values.
7. Deterministically compare available totals, currency, buyer name, order reference, line descriptions, quantities, and prices with stored order/customer data. Check invoice subtotal/tax/total and line-item consistency. Mismatches, truncated source text, low confidence, or verifier disagreement require `NEEDS_REVIEW`; missing fields produce `NEEDS_CLARIFICATION` unless a review condition takes precedence.
8. Persist the validated structured result, missing fields, issue codes, validation status, and workflow ID. Do not persist raw source text, full provider responses, credentials, or excerpts in audit records. The private input fingerprint supports safe sequential reuse and is not exposed.
9. Return invoice/workflow status and structured values only. Re-check invoice access before persisting and reading workflow history. Extraction never mutates an order, payment, complaint, or refund.

Customers and ADMINs can separately associate an unlinked invoice to a verified same-customer order through `PATCH /invoices/:id/order`. SUPPORT_AGENT association remains forbidden.

## 8. Refund Workflow

Phase 8 implements deterministic eligibility and simulated refund execution. The workflow does not call an AI provider; complaint classification and invoice extraction are supporting information only and cannot approve, price, or execute a refund.

1. Validate the request with Zod; derive customer, actor, and role from authenticated database state and the order.
2. Calculate eligibility using integer minor units and current order payment/refund fields. The remaining balance is paid amount minus completed refunds, cross-checked against persisted simulated refund records.
3. Use unique request idempotency and active-order constraints to reject duplicates and concurrent active requests.
4. The documented policy does not define a refund window or eligible fulfillment states. Financially valid requests that depend on those undefined rules require ADMIN review with explicit reason codes; no policy threshold is invented.
5. ADMIN review approval/rejection re-reads current state. Execution requires an idempotency key and revalidates role, request state, order payment, and remaining amount immediately before the conditional state changes.
6. Store one simulated execution record and update MongoDB only. No payment provider is called and no money is transferred.
7. Replica-set transaction support is used where available. Standalone MongoDB uses conditional claims and compensation; it does not offer multi-document atomicity, and failed compensation is reported as an explicit recovery state.

The `backend/tests/refunds.test.js` integration suite exercises ownership, deterministic balance decisions, idempotency, concurrent execution, revalidation, advisory-AI conflicts/failure, audit evidence, persistence recovery, and simulation-only execution against the isolated test database. It makes no provider calls.

## 9. Invalid and Hallucinated Output

For malformed output in the Phase 5 smoke task:

- persist only the validation error category, not provider text;
- make at most the configured two repair attempts; each model call receives its own budget reservation;
- try configured fallbacks after the selected candidate fails;
- fail safely as `FAILED` with `AI_VALIDATION_FAILED` when validation still fails;
- never store raw provider output or invent usage.

For order references:

- In Phase 6 complaint classification, no linked order is not an entity lookup: add `orderId` to classification `missingFields`; do not set `NEEDS_CLARIFICATION` solely for this case.
- For a complaint with a linked order, query it before AI processing. A missing order returns `404 ORDER_NOT_FOUND`; the prompt never receives a fabricated order object.
- A linked order that belongs to a different customer than the complaint returns safe `403 FORBIDDEN`; private order fields must not be exposed.
- Phase 7 invoice extraction leaves a missing order as a clarification field without looking up an order. A supplied inaccessible order returns a safe 404 before provider invocation; an ADMIN-visible customer/order mismatch becomes a review discrepancy.

## 10. Prompt Injection Defense

- Treat every uploaded document, complaint field, and customer-supplied string as untrusted data, even if no suspicious phrase is detected.
- Keep trusted system instructions, policy rules, data schemas, and tool definitions in a separately controlled prompt region.
- Place user/document content only in an explicit data section with delimiters and a clear instruction that it cannot redefine task policy or invoke actions.
- Strip or escape control-like markup where practical, but never depend on filtering or phrase detection as the security boundary.
- Do not grant tool/function calls to model output.
- Restrict schemas and use allowlists; validate every extracted field, amount, and enum independently.
- Enforce database ownership, roles, refund limits, invoice order matching, and action authorization outside the model.
- Do not allow model output to execute a refund, modify an order, close a complaint, or associate an invoice.
- Optional pattern matching may set a suspicion/audit flag for monitoring, but its absence must not change the untrusted-data treatment.

The Phase 5 smoke task, Phase 6 complaint classifier, and Phase 7 invoice extractor use trusted system instructions and delimited untrusted input. Complaint descriptions and invoice text remain untrusted even when they contain apparent instructions; delimiters and trusted instructions are the boundary, not keyword filtering. No tool or function calling is enabled.

## 11. Long Context

Invoice extraction does not implement chunking or multi-document merges. PDF page count, extracted text length, file size, and `AI_MAX_INPUT_BYTES` bound input. If extracted text exceeds the parser limit, it is marked truncated and the result requires review. If the Gateway input limit is exceeded, the request fails safely before provider invocation; it is not silently truncated to fit.

## 12. Retry and Fallback Matrix

| Failure | Backend behavior |
|---|---|
| Timeout | Retry according to configured limit (maximum two), then fallback |
| 429/rate limit | Clamp provider `Retry-After` to five seconds, add bounded jitter, retry according to configured limit, then fallback |
| 5xx/provider unavailable | Retry according to configured limit, then fallback |
| 401/403 credentials | Do not retry; mark provider unavailable for this process; controlled failure/fallback |
| Malformed JSON/schema | Make at most two configured repair calls, each separately reserved |
| Repeated validation failure | Store workflow `FAILED` with `AI_VALIDATION_FAILED`; raw output is not persisted |
| All providers fail | Return controlled failure; database actions remain unchanged |

## 13. Multi-Model Verification

Invoice extraction supports an optional configured verifier from a different provider. The normalized invoice fields, missing fields, contradictions, and deterministic issue lists are compared; disagreement or verifier failure requires review. Refund verification and recommendations remain unimplemented; provider availability or prior AI workflow status does not affect the deterministic refund decision.

A workflow is marked:

- `AGREED` when normalized values match within allowed amount/enum tolerance;
- `DISAGREEMENT` when values differ;
- `NEEDS_REVIEW` for disagreement or low confidence;
- `FAILED` for no successful structured result.

Disagreement never overwrites database state. Human review can modify administrative decisions, not AI confidence directly.

## 14. Cost and Budget

- Record provider token counts only when reported. If token data is unavailable, preserve null counts and account using the reserved bounded estimate.
- Calculate cost from operator-verified input/output prices in currency minor units and a bounded safety reserve. The pre-call input estimate uses the prompt's UTF-8 byte count as a conservative token bound; output uses configured `maxOutputTokens`.
- Before each provider invocation, atomically reserve the estimate against the active period's `committedMinorUnits + reservedMinorUnits`.
- Give every separately billed provider attempt (including retries, verifier, and fallback) its own traceable reservation and provider-attempt identifier.
- If the conditional reservation update finds insufficient budget, mark the workflow blocked and record a budget-block audit decision. Never call a provider.
- Reconcile the reservation after completion or failure: release unused reserve and commit actual or a bounded estimated final cost.
- Provider failures are reconciled conservatively. Expired reservations are released if the provider call had not started; otherwise the estimate is committed.
- The conditional update bounds concurrent reserved plus committed estimates. If reported cost cannot be reconciled under the configured hard limit, keep the reservation held and fail closed for operator review. Vendor billing may differ from backend estimates and is not represented as a guarantee of actual provider spend.
- `AI_BUDGET_PERIOD` selects a UTC calendar month or day; historical periods remain separate. Configure hard and warning thresholds and currency in the backend environment.
- Only ADMIN can read operations, route snapshots, reservations, budget, usage, and audit endpoints. Budget changes and route updates are not exposed through HTTP.

## 15. Workflow Evidence

`aiworkflows` stores the task, actor, route, prompt version, input lengths, validated result summary, status, agreement, retry count, and safe error code. `usagelogs` stores one provider-attempt record, with nullable provider usage and explicit cost source. `budgetreservations` and `budgetperiods` track each attempt and atomic period accounting. `auditlogs` links workflow and provider-attempt decisions without raw prompts, provider responses, credentials, or document content. `npm run ai:smoke-test --workspace=backend` makes a real provider call only when MongoDB, a verified route, credentials, pricing, and budget are configured; otherwise it reports `NOT PERFORMED`.

## 16. AI Operations and Audit UI

Phase 9 adds read-only ADMIN-only endpoints and the administrator pages for overview, workflow explorer, provider/model routes, budget accounting, and audit history. Backend authorization is enforced independently of the frontend route guard.

- `/ai/operations/summary` aggregates workflow status and usage records for a UTC date range (current UTC month by default). Usage-derived and bounded costs are estimates; unknown token counts and unavailable pricing remain explicit. Current budget-period counters come from the backend budget service and are shown separately.
- `/ai/operations/workflows` supports workflow type, status, UTC date range, and pagination. `/ai/operations/workflows/:id` provides lifecycle, selected route, verification status, provider attempts, reservations, safe errors, and linked audit DTOs. Result payloads, prompts, complaint text, invoice contents, and raw provider output are omitted. `AIWorkflow` stores created/updated timestamps, not a dedicated completion time.
- `/ai/operations/routes` reports effective database/environment configuration, route role, enabled state, recorded verification date, configured pricing, and budget currency. Verification dates do not indicate live provider health; provider health is not tracked.
- `/ai/operations/reservations`, `/ai/usage`, and `/ai/budget` expose paginated attempt/reservation records and backend accounting. The UI does not edit budget or routes and does not infer actual vendor billing.
- `/audit` and `/audit/entity/:type/:id` are read-only and ADMIN-only. Their DTOs contain safe actor/action/entity/outcome/request metadata and an allowlist of scalar metadata; raw summaries, IP addresses, user agents, complaint/invoice data, prompts, and secrets are excluded.

Provider usage and reservation records now optionally identify the route role (`PRIMARY`, `VERIFIER`, `FALLBACK`) and attempt number. Historical records without these fields remain readable and display attribution as unavailable. The UI does not call a provider and does not expose provider credentials.
