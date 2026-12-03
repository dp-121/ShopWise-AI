# SHOPWISE AI - Database Design

## 1. General Conventions

- ObjectId is the primary Mongoose document identifier.
- External references use ObjectId fields with `ref`.
- Currency is stored as `minorUnits` (integer) and `currency` (ISO 4217), for example paise and `INR`.
- Timestamps use `createdAt` and `updatedAt`.
- Status strings are central constants.
- Soft deletion is preferred for products and users.
- Sensitive fields are never stored in logs.
- Unique indexes protect duplicate and concurrent operations.

## 2. users

**Purpose:** Authentication, profile, role, and account state.

**Important fields:** `name`, `email` (normalized), `passwordHash`, `role`, `phone`, `isActive`, `lastLoginAt`.

**References:** Referenced by orders, complaints, refund requests, audit logs, and invoice ownership.

**Validation:** Unique normalized email, minimum password policy before hashing, allowed role enum (`ADMIN`, `SUPPORT_AGENT`, `CUSTOMER`), bcrypt result not exposed.

**Indexes:** unique `{email: 1}`; `{role: 1, isActive: 1}`.

## 3. products

**Purpose:** Catalog and inventory.

**Important fields:** `name`, `description`, `sku`, `priceMinorUnits`, `currency`, `stockQuantity`, `category`, `status`.

**Validation:** SKU unique, price >= 0, stock >= 0, status enum (`ACTIVE`, `ARCHIVED`). New products start `ACTIVE`; archive operations are soft updates.

**Indexes:** unique `{sku: 1}`; `{status: 1, category: 1}`; text index for name/description.

## 4. orders

**Purpose:** Purchase records and authoritative payment/refund state.

**Important fields:** `customerId`, `orderNumber`, `items[{productId, nameSnapshot, quantity, unitPriceMinorUnits, lineTotalMinorUnits}]`, `subtotalMinorUnits`, `taxMinorUnits`, `totalMinorUnits`, `paidMinorUnits`, `refundedMinorUnits`, `currency`, `status`, `paymentStatus`, `idempotencyKey`, timestamps.

**References:** customer user, product IDs snapshot, optional support assignee.

**Validation:** One order item minimum, all quantities positive, paid <= total, refunded <= paid, no negative totals.

**Indexes:** unique `{orderNumber: 1}`; `{customerId: 1, createdAt: -1}`; `{status: 1, createdAt: -1}`.

**Idempotency index:** when order creation uses an optional caller-supplied key, use a partial unique index on `{customerId: 1, idempotencyKey: 1}` with `partialFilterExpression: { idempotencyKey: { $type: "string", $gt: "" } }`. This scopes the key by customer and ignores absent, null, or empty values. The application must also reject or normalize keys outside a configured length/character policy.

The Phase 3 order and payment status enums are respectively `PENDING`, `CONFIRMED`, `PROCESSING`, `SHIPPED`, `DELIVERED`, `CANCELLED` and `UNPAID`, `PAID`, `PARTIALLY_REFUNDED`, `REFUNDED`. New orders begin `PENDING` and `UNPAID`; no payment status or paid/refunded amount is accepted from clients. The initial tax policy is explicitly zero tax until a tax rule is approved. All items in one order must use the same currency.

Order creation snapshots the current product name and minor-unit price, conditionally decrements stock, and writes the order and success audit event. In a replica set, the stock/order/audit writes run in one transaction. On standalone MongoDB, all request validation occurs before writes; stock changes use conditional updates, and earlier decrements are compensated if a later decrement or order insert fails. This fallback is not crash-atomic: a process or database failure between writes may require inventory reconciliation. If a standalone audit insert fails after the order is persisted, the API returns an explicit `AUDIT_WRITE_FAILED`; the client must inspect current state before retrying. Only `PENDING` or `CONFIRMED` orders may be cancelled; cancellation restores the reserved stock. No payment or refund processing is implemented in this phase.

## 5. complaints

**Purpose:** Customer issue submission and support workflow.

**Important fields:** `customerId`, `orderId`, `title`, `description`, `category`, `severity`, `status`, `missingFields[]`, `assigneeId`, `aiWorkflowIds[]`, `resolutionSummary`, timestamps.

**References:** customer, order, support agent, AI workflows.

**Validation:** Title and description length limits; category enum (`PRODUCT_QUALITY`, `DELIVERY`, `BILLING`, `ACCOUNT`, `OTHER`); severity enum (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`); status enum (`OPEN`, `IN_PROGRESS`, `RESOLVED`, `CLOSED`); order must belong to customer for customer submissions. Category and severity submitted in Phase 3 are user-reported, not AI classifications.

**Indexes:** `{customerId: 1, createdAt: -1}`; `{orderId: 1}`; `{status: 1, assigneeId: 1}`.

Customer complaint ownership is derived from the authenticated user. ADMIN/SUPPORT_AGENT submissions require an existing CUSTOMER `customerId`; when an `orderId` is supplied, it must belong to that customer. SUPPORT_AGENT-created complaints are assigned to that agent. ADMIN may set or change an active SUPPORT_AGENT assignee. Customer reads are owner-scoped; support reads and updates are assignment-scoped. Phase 6 reuses `missingFields` and `aiWorkflowIds`: the latter is updated atomically with `$addToSet` when a classification workflow is created. Accepted classifications may update category, severity, and missing fields; results requiring review preserve those business fields. Complaint DTOs expose AI workflow summaries to staff roles only. No complaint schema or index change was introduced.

## 6. invoices

**Purpose:** Upload metadata and extracted invoice intelligence.

**Important fields:** `customerId`, optional `orderId`, `uploadedBy`, `originalFileName`, private random `storedFileKey`, `mimeType`, `fileSize`, `documentStatus`, `parserMetadata{status, pageCount, extractedCharacterCount, textTruncated}`, `extractedData`, private `extractionFingerprint`, `missingFields[]`, `contradictions[]`, `validationStatus`, `ocrStatus`, `sourceSha256`, `chunkIds[]`, `aiWorkflowIds[]`.

**References:** customer, order, uploader, AI workflows.

**Validation:** Whitelisted MIME types and matching file signatures, configurable file-size, PDF-page, and parser-text limits, extracted data constrained by the strict invoice Zod schema before persistence, and hash-based duplicate detection. Raw extracted text is transient and is never persisted. Image OCR is not implemented.

**Statuses:** `documentStatus` is `UPLOADED` or `PARSING_FAILED`; `validationStatus` is `PENDING`, `EXTRACTED`, `NEEDS_CLARIFICATION`, or `NEEDS_REVIEW`. Parser status is `TEXT_EXTRACTED`, `NO_TEXT`, `PARSING_FAILED`, or `NOT_APPLICABLE`. OCR status is `NOT_REQUIRED`, `PENDING_NOT_IMPLEMENTED`, `REQUIRED_NOT_IMPLEMENTED`, or `NOT_EVALUATED`.

**Indexes:** `{customerId: 1, createdAt: -1}`; `{orderId: 1}`; `{sourceSha256: 1}`; `{validationStatus: 1}`.

**Duplicate upload index:** use a compound partial unique index on `{customerId: 1, sourceSha256: 1}` with `partialFilterExpression: { sourceSha256: { $type: "string", $gt: "" } }`. The required `customerId` scopes detection to the owner. It does not merge documents owned by different customers. Duplicate uploads are rejected with `INVOICE_DUPLICATE`; a prior invoice ID is included only if the caller is authorized to access that invoice.

The `orderId` field remains optional. A customer or ADMIN may upload without an order; the system stores metadata, records `orderId` as missing, and sets `NEEDS_CLARIFICATION`. SUPPORT_AGENT upload requires an order assigned to that agent, and support access is limited to invoices associated with currently assigned orders; support agents cannot associate invoices. Later association is available to an authorized customer or ADMIN and requires an existing order; customer ownership must match. Phase 7 stores strict structured invoice fields separately from printed values, missing fields, and bounded issue codes. `extractionFingerprint` is a private SHA-256 digest used only for safe sequential-result reuse and is excluded from all DTOs. `INVOICE_MAX_PDF_PAGES` limits text processing to the first configured number of pages, while `pageCount` records the document's total pages and `textTruncated` indicates omitted pages or character truncation. An input over `AI_MAX_INPUT_BYTES` fails before a provider call; chunking is not implemented.

The upload file and invoice/audit database writes are separate storage systems. When MongoDB supports transactions, invoice metadata and its success audit event share a transaction; file persistence still requires cleanup/reconciliation if that database transaction fails. On standalone MongoDB, the invoice write and audit insert are not atomic; an audit failure can occur after metadata is persisted and must be resolved by inspecting current state. Local file persistence across ByteXL Nimbus restarts or replicas remains an assumption requiring deployment verification.

## 7. refundrequests

**Purpose:** Refund recommendation, approval, and state machine.

**Important fields:** `requestNumber`, `orderId`, `customerId`, `requestedBy`, `requestedByRole`, `reason`, `requestedMinorUnits`, `approvedAmountMinor`, `eligibleMinorUnits`, `paidMinorUnits`, `alreadyRefundedMinorUnits`, `currency`, order/payment status snapshots, `deterministicDecision`, `status`, `reviewStatus`, `reviewedBy`, `reviewedAt`, `reviewReasonCode`, `executionStatus`, `activeRefundOrderId` (ObjectId, set only while active), `requestIdempotencyKey`, `idempotencyKey` (execution key bound on the first accepted approval attempt), `executionAttemptId`, `completedRefundId`, evaluation/approval/execution timestamps.

**References:** order, customer, requester, approver, completed refund.

**Validation:** `customerId` is required and derived from the associated order; requested amount is a positive safe integer in minor units; currency is copied from the order; execution is limited to current paid-minus-refunded balance; the deterministic decision is persisted as the sole eligibility authority. Phase 8 does not run or persist an AI refund recommendation.

**Indexes:** unique `{requestNumber: 1}`; `{orderId: 1, status: 1}`; `{customerId: 1, createdAt: -1}`; unique `{activeRefundOrderId: 1}` with `partialFilterExpression: { activeRefundOrderId: { $type: "objectId" } }`; unique `{customerId: 1, requestIdempotencyKey: 1}`; unique partial `{customerId: 1, idempotencyKey: 1}` with `partialFilterExpression: { idempotencyKey: { $type: "string", $gt: "" } }`.

**Active-request prevention:** While a request is in `PENDING`, `NEEDS_REVIEW`, `APPROVED`, or `PROCESSING`, set `activeRefundOrderId` to its `orderId`. Clear it when the request reaches terminal `REJECTED`, `COMPLETED`, or `FAILED` state. The partial unique index allows only one active request per order without relying on a partial-filter `$in` expression. Creation and state transitions set/clear the field with conditional updates; concurrent creation attempts for the same order contend on the unique index, so only one succeeds. Duplicate-key conflicts return the existing active request or a safe conflict response.

**Request and execution idempotency:** The request-creation key is stored as `requestIdempotencyKey`, scoped by customer, and the same key/payload returns the original request. The execution `idempotencyKey` is bound to the request on the first accepted ADMIN execution attempt and copied to the `refunds` record. Every execution retry must reuse the identical key; a different key is rejected as a conflict. Only one request per order may remain active. `executionAttemptId` lets standalone recovery distinguish its own conditional claim from a concurrent attempt.

**Phase 8 eligibility policy:** `refund-eligibility.v1` calculates `remainingRefundableMinor = paidMinorUnits - refundedMinorUnits` using validated safe integers and verifies the completed simulated-refund sum agrees with the order counter. Unpaid, inconsistent, zero-balance, and over-balance cases are not executable. No allowed fulfillment states or refund-window duration is defined in the approved design, so otherwise valid requests require ADMIN review and carry `ORDER_STATUS_REQUIRES_REVIEW` and `REFUND_WINDOW_POLICY_UNCONFIGURED`; the engine does not infer a period or automatic status rule. No invoice/complaint evidence requirement is defined. Final execution recalculates these facts again.

## 8. refunds

**Purpose:** Immutable simulated refund transaction evidence.

**Important fields:** `refundNumber`, `refundRequestId`, `orderId`, `customerId`, `amountMinorUnits`, `currency`, `status`, `simulatedProviderReference`, `executedBy`, `idempotencyKey`, timestamps.

**Validation:** required `customerId` copied from the approved request; amount positive, equals approved request amount, status enum.

**Indexes:** unique `{refundNumber: 1}`; unique `{refundRequestId: 1}`; `{orderId: 1, createdAt: -1}`; unique `{customerId: 1, idempotencyKey: 1}` with `partialFilterExpression: { idempotencyKey: { $type: "string", $gt: "" } }`.

The `{refundRequestId: 1}` index is unconditional and prevents a request from producing more than one refund record. The customer-scoped partial idempotency index ignores absent, null, or empty values and ensures the approval key copied from `refundrequests` cannot be reused for a different refund by that customer. `simulatedProviderReference` is an internal `SIM-...` identifier, not a payment-provider reference; creating a refund record never transfers funds.

## 9. aiworkflows

**Purpose:** End-to-end AI task and verification record.

**Important fields:** `workflowType`, `entityType`, `entityId`, `submittedBy`, `requestId`, `promptVersion`, `status`, `inputMetadata`, `selectedRoute` (provider, model, route role, recorded verification date), `primaryResult`, `verificationResult`, `agreement`, `retryCount`, `errorCode`, `budgetDecision`, timestamps.

**References:** submitting user; complaint workflows record entity type `COMPLAINT` and complaint ID; invoice workflows record entity type `INVOICE` and invoice ID.

**Status enum:** `PROCESSING`, `SUCCEEDED`, `NEEDS_REVIEW`, `FAILED`, `BUDGET_BLOCKED`. Implemented task types are `GATEWAY_SMOKE_TEST`, `COMPLAINT_CLASSIFICATION`, and `INVOICE_EXTRACTION`; refund recommendations remain unimplemented. Complaint workflows use prompt version `complaint-classification.v1`; invoice extraction uses `invoice-extraction.v1`. `inputMetadata` stores character/byte counts only. The bounded `primaryResult` and optional `verificationResult` contain schema-validated classification or invoice fields; `agreement` records verification state, and `errorCode` stores a safe error category. Never persist raw prompts, provider responses, credentials, complaint descriptions, or extracted invoice text.

**Indexes:** `{submittedBy: 1, createdAt: -1}`; `{workflowType: 1, status: 1, createdAt: -1}`; `{requestId: 1}`; `{createdAt: -1, _id: -1}`.

## 10. auditlogs

**Purpose:** Append-only operational and security audit trail.

**Important fields:** `action`, `actorId`, `actorRole`, `entityType`, `entityId`, `requestId`, `eventKey`, `outcome`, `beforeSummary`, `afterSummary`, `ipAddress`, `userAgent`, `metadata`, timestamp. Workflow and provider-attempt relationships are represented by `entityType`/`entityId` and bounded metadata; they are not separate top-level reference fields.

**Validation:** Append-only service; entity types include `PRODUCT`, `ORDER`, `COMPLAINT`, `INVOICE`, `AI_WORKFLOW`, `REFUND_REQUEST`, and `REFUND`. `entityId` may be null for request-level events that occurred before an entity existed. Provider-attempt identifiers and safe provider/model/error categories belong in bounded metadata; do not persist passwords, provider keys, raw auth headers, prompts, complaint descriptions, refund free-text reasons, or full document text.

**Indexes:** `{actorId: 1, createdAt: -1}`; `{entityType: 1, entityId: 1, createdAt: -1}`; `{action: 1, createdAt: -1}`; `{createdAt: -1, _id: -1}`; unique `{eventKey: 1}` with `partialFilterExpression: { eventKey: { $type: "string", $gt: "" } }`.

`eventKey` is deterministically derived from the request/workflow identifier, event action, and stable attempt identifier, making retries of one attempt idempotent while preserving distinct concurrent blocked attempts. Mongoose save and query middleware reject audit updates and deletes; the HTTP audit API is read-only. This is application-level immutability, not protection against direct database-admin writes. The Phase 9 audit DTO allowlists scalar safe metadata and omits summaries, IP addresses, user agents, and unrestricted metadata.

For Phase 3, mutations and their audit inserts share a MongoDB transaction when the connected topology supports transactions. On standalone MongoDB, the application writes the audit event synchronously after a successful business write and returns an explicit `AUDIT_WRITE_FAILED` if confirmation fails; the business write may already have committed and must be checked before a client retry. This is not an all-or-nothing transaction guarantee.

## 11. usagelogs

**Purpose:** Provider-attempt usage and cost evidence.

**Important fields:** `workflowId`, `requestId`, unique `providerAttemptId`, `taskType`, `provider`, `modelIdentifier`, optional `routeRole` and `attemptNumber`, `inputTokens`, `outputTokens`, `totalTokens`, `usageSource`, `estimatedCostMinorUnits`, `costMinorUnits`, `costSource`, `currency`, `outcome`, `errorCategory`, `httpStatus`, timestamp.

**Validation:** Provider token values are recorded only when returned. Missing provider usage remains null; a derived total is identified as derived. Cost is calculated from verified configured prices in currency minor units. When usage is unavailable after a call, record a bounded estimate, not fabricated token counts. A call blocked before contacting a provider has outcome `BLOCKED` and no cost value.

**Indexes:** unique `{providerAttemptId: 1}`; `{workflowId: 1, createdAt: 1}`; `{taskType: 1, createdAt: -1}`; `{provider: 1, modelIdentifier: 1, createdAt: -1}`; `{requestId: 1, createdAt: -1}`; `{createdAt: -1, _id: -1}`.

## 12. budgetperiods

**Purpose:** Store the AI hard budget and atomic committed/reserved accounting state for one reset period.

**Important fields:** `periodKey`, `periodStart`, `periodEnd`, `configuredLimitMinorUnits`, `warningThresholdMinorUnits`, `committedMinorUnits`, `reservedMinorUnits`, `activeReservations[]`, `currency`.

**Validation:** committed and reserved values are non-negative. A provider call is started only after a conditional atomic update confirms the estimated reservation fits under the configured period limit.

**Indexes:** unique `{periodKey: 1}`; `{periodStart: -1}`; `{activeReservations.expiresAt: 1}`.

**Concurrency:** before creating the separate reservation record or calling a provider, atomically increment `reservedMinorUnits` and append a reservation claim only if `committedMinorUnits + reservedMinorUnits + estimatedCostMinorUnits <= configuredLimitMinorUnits`. The active claim includes its expiry so a process failure between the counter update and reservation-row insert can be safely released. A rejected conditional update creates a blocked budget decision and no provider call. This does not rely on summing historical usage logs.

**Reset:** `AI_BUDGET_PERIOD` selects UTC calendar `monthly` or `daily` boundaries. `AI_BUDGET_LIMIT_MINOR_UNITS`, `AI_BUDGET_WARNING_MINOR_UNITS`, and `AI_BUDGET_CURRENCY` initialize the period when it is first created. Historical periods remain as evidence and are not reused for atomic reservations. Expired reservations are released if no provider call started; if a call may have started, the full bounded estimate is committed.

## 13. budgetreservations

**Purpose:** Make individual AI reservations traceable and reconcileable.

**Important fields:** `reservationId`, `periodKey`, `workflowId`, `providerAttemptId`, `requestId`, `taskType`, `provider`, `modelIdentifier`, optional `routeRole` and `attemptNumber`, `estimatedCostMinorUnits`, `actualCostMinorUnits`, `committedMinorUnits`, `releasedMinorUnits`, `status`, `reconciliationStatus`, `expiresAt`, `currency`, timestamps.

**Validation:** status is one of `RESERVING`, `RESERVED`, `CALLING`, `RECONCILING`, `COMMITTED`, `RELEASED`, `EXPIRED`, or `FAILED`; all amount fields are non-negative. A unique reservation and provider-attempt ID are generated for each separately billed request, including retries, fallback, and verification.

**Indexes:** unique `{reservationId: 1}`; unique `{providerAttemptId: 1}`; non-unique `{workflowId: 1}`; `{periodKey: 1, status: 1}`; `{expiresAt: 1}`; `{createdAt: -1, _id: -1}`.

The Phase 9 administrator operations endpoints aggregate persisted workflows, usage, reservations, and the current budget period. The trace attribution fields are optional to preserve older rows; historical attempts without them display attribution as unavailable. Route pricing snapshots use the configured `AI_BUDGET_CURRENCY`; this is the accounting currency, not a provider billing statement.

An AI workflow may have multiple provider attempts (primary, verifier, retry, or fallback), so `workflowId` is non-unique. The period counter and active claim are updated together with a single-document conditional atomic operation. Reservation-row creation and reconciliation use recoverable states; expired claims are reconciled on the next budget operation. Reconciliation removes the estimate from reserved and adds provider-reported cost or a bounded estimate to committed, while releasing unused reserve. If reported cost cannot fit under the hard limit, the reservation remains held and the workflow fails closed for operator review; external provider billing can still differ from the backend estimate.

## 14. aimodelroutes

**Purpose:** Runtime provider/model routing configuration without rebuilding business logic.

**Important fields:** `taskType`, `provider`, `modelIdentifier`, `routeRole` (`PRIMARY`, `VERIFIER`, `FALLBACK`), `temperature`, `maxOutputTokens`, `timeoutMs`, `retryLimit`, `repairLimit`, `safetyReserveBasisPoints`, verified input/output prices per million tokens, `enabled`, `priority`, `verifiedAvailableAt`.

**Indexes:** unique `{taskType: 1, provider: 1, priority: 1}`; `{taskType: 1, enabled: 1, routeRole: 1, priority: 1}`.

Environment configuration is the initial route source; database route records take precedence when present. A recorded verification date and configured price are operator-supplied evidence, not a live availability guarantee. No provider, model identifier, availability, or free pricing is assumed. Implemented task types are `GATEWAY_SMOKE_TEST`, `COMPLAINT_CLASSIFICATION`, and `INVOICE_EXTRACTION`; refund AI routes remain unimplemented.

## 15. Transaction Strategy

For MongoDB deployments with replica-set support:

1. Begin a session.
2. Re-read the refund request and order inside the transaction.
3. Recalculate `eligibleMinorUnits = paidMinorUnits - refundedMinorUnits` from the order and validate currency and payment status.
4. Never trust `eligibleMinorUnits`, `paidMinorUnits`, or `alreadyRefundedMinorUnits` previously stored on the request or produced by AI. Recalculate and compare the approved execution amount against current database values.
5. Confirm `APPROVED`, final ADMIN authorization, matching request state, and that no completed refund exists for the request.
6. Confirm the request's `idempotencyKey` matches the key supplied by the approval request; bind it once if not yet set. A different key on an already-bound request is a conflict.
7. Conditionally claim the request by changing `status` from `APPROVED` to `PROCESSING` using `_id` and `status` filters. Zero modified documents means another attempt owns or already completed the operation.
8. Insert an immutable refund keyed by the unique `refundRequestId` and the same customer-scoped `idempotencyKey`.
9. Atomically increment order `refundedMinorUnits` only if `refundedMinorUnits + approvedAmount <= paidMinorUnits`.
10. Set request `COMPLETED` and clear `activeRefundOrderId`.
11. Insert successful refund audit evidence inside the same transaction.
12. Commit. The request, refund, order balance, and success audit evidence become visible together.

If the transaction fails or aborts, no state mutation may be reported as successful. Retries must re-read terminal state and accurately report success, already-completed, or retryable failure.

For a blocked or duplicate attempt where no mutation occurs, or where the refund transaction aborts, write a separate durable audit event after the transaction outcome is known. Do not rely on an audit insert inside an aborted transaction; it would be rolled back. Derive a unique `eventKey` from the request/workflow ID, action, and stable attempt ID so retrying the same attempt is idempotent while separate attempts remain auditable. If successful audit delivery is asynchronous, insert an immutable outbox event in the successful refund transaction and publish it once to `auditlogs`.

If transactions are unavailable (for example a non-replica standalone database), enforce:

- unique refund key/idempotency key;
- conditional status claim;
- optimistic re-read;
- terminal status set only after validated insertion;
- no in-place refund amount corrections;
- retry-safe API behavior.

This fallback provides conditional-write protection but does not provide all-or-nothing transaction guarantees. Standalone MongoDB deployments must not be described as transaction-safe, and Nimbus/Atlas deployment documentation must confirm replica-set or transaction support before production execution.
