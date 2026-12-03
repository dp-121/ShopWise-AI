import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";

const testMongoUri =
  process.env.SHOPWISE_TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/shopwise_ai_phase2_test";
if (new URL(testMongoUri).pathname.slice(1) !== "shopwise_ai_phase2_test") {
  throw new Error("Refund tests may only use the shopwise_ai_phase2_test database.");
}

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = testMongoUri;
process.env.JWT_SECRET = "shopwise-phase-eight-test-secret-with-at-least-32-characters";
process.env.JWT_EXPIRES_IN = "1h";
process.env.BCRYPT_SALT_ROUNDS = "10";

const [
  { default: mongoose },
  { default: app },
  { default: User },
  { default: Order },
  { default: Complaint },
  { default: Invoice },
  { default: AIWorkflow },
  { default: AuditLog },
  { default: RefundRequest },
  { default: Refund },
  { createAccessToken },
] = await Promise.all([
  import("mongoose"),
  import("../src/app.js"),
  import("../src/models/User.js"),
  import("../src/models/Order.js"),
  import("../src/models/Complaint.js"),
  import("../src/models/Invoice.js"),
  import("../src/models/AIWorkflow.js"),
  import("../src/models/AuditLog.js"),
  import("../src/models/RefundRequest.js"),
  import("../src/models/Refund.js"),
  import("../src/utils/jwt.js"),
]);

let server;
let baseUrl;

before(async () => {
  await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 3000 });
  await Promise.all([
    User.init(),
    Order.init(),
    Complaint.init(),
    Invoice.init(),
    AIWorkflow.init(),
    AuditLog.init(),
    RefundRequest.init(),
    Refund.init(),
  ]);
  server = app.listen(0);
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Order.deleteMany({}),
    Complaint.deleteMany({}),
    Invoice.deleteMany({}),
    AIWorkflow.deleteMany({}),
    RefundRequest.deleteMany({}),
    Refund.deleteMany({}),
  ]);
  await AuditLog.collection.deleteMany({});
});

after(async () => {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

async function api(path, { method = "GET", body, token } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json() };
}

async function principal(role) {
  const user = await User.create({
    name: `${role} Refund Test`,
    email: `${role.toLowerCase()}-${randomUUID()}@example.test`,
    passwordHash: "not-used-by-token-tests",
    role,
  });
  return { user, token: createAccessToken(user.id) };
}

async function paidOrder(customerId, overrides = {}) {
  const totalMinorUnits = overrides.totalMinorUnits ?? 1000;
  const paidMinorUnits = overrides.paidMinorUnits ?? totalMinorUnits;
  const refundedMinorUnits = overrides.refundedMinorUnits ?? 0;
  let paymentStatus = overrides.paymentStatus;
  if (!paymentStatus) {
    paymentStatus =
      paidMinorUnits === 0
        ? "UNPAID"
        : refundedMinorUnits === 0
          ? "PAID"
          : refundedMinorUnits === paidMinorUnits
            ? "REFUNDED"
            : "PARTIALLY_REFUNDED";
  }
  return Order.create({
    customerId,
    orderNumber: `ORD-${randomUUID().slice(0, 12)}`,
    items: [
      {
        productId: new mongoose.Types.ObjectId(),
        nameSnapshot: "Refund test product",
        quantity: 1,
        unitPriceMinorUnits: totalMinorUnits,
        lineTotalMinorUnits: totalMinorUnits,
      },
    ],
    subtotalMinorUnits: totalMinorUnits,
    taxMinorUnits: 0,
    totalMinorUnits,
    paidMinorUnits,
    refundedMinorUnits,
    currency: "INR",
    status: overrides.status || "DELIVERED",
    paymentStatus,
    ...(overrides.supportAssigneeId
      ? { supportAssigneeId: overrides.supportAssigneeId }
      : {}),
  });
}

async function submitRefund(customer, order, options = {}) {
  return api("/refunds/request", {
    method: "POST",
    token: options.token || customer.token,
    body: {
      orderId: order._id.toString(),
      requestedMinorUnits: options.amount ?? 400,
      reason: options.reason || "Product did not meet expectations",
      idempotencyKey: options.key || `request-${randomUUID()}`,
      ...(options.extra || {}),
    },
  });
}

async function approveRefund(admin, refundRequestId, key = `execute-${randomUUID()}`) {
  return api(`/refunds/${refundRequestId}/approve`, {
    method: "POST",
    token: admin.token,
    body: { expectedStatus: "NEEDS_REVIEW", idempotencyKey: key },
  });
}

async function requestAndApprove(customer, admin, order, amount, keyPrefix = "case") {
  const created = await submitRefund(customer, order, {
    amount,
    key: `${keyPrefix}-request-${randomUUID()}`,
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.data.refundRequest.status, "NEEDS_REVIEW");
  return approveRefund(
    admin,
    created.data.data.refundRequest.id,
    `${keyPrefix}-execute-${randomUUID()}`,
  );
}

test("customer can request a refund for their own order with a deterministic decision", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const response = await submitRefund(customer, order, { amount: 375 });

  assert.equal(response.status, 201);
  const record = response.data.data.refundRequest;
  assert.equal(record.customerId, customer.user.id);
  assert.equal(record.requestedMinorUnits, 375);
  assert.equal(record.deterministicDecision.eligible, true);
  assert.equal(record.deterministicDecision.decision, "NEEDS_REVIEW");
  assert.equal(record.deterministicDecision.approvedAmountMinor, 375);
  assert.equal(record.deterministicDecision.remainingRefundableMinor, 1000);
  assert.equal(record.deterministicDecision.policyVersion, "refund-eligibility.v1");
  assert.ok(record.deterministicDecision.reasonCodes.includes("ORDER_STATUS_REQUIRES_REVIEW"));
  assert.ok(record.deterministicDecision.reasonCodes.includes("REFUND_WINDOW_POLICY_UNCONFIGURED"));
});

test("customer cannot request a refund for another customer's order", async () => {
  const customer = await principal("CUSTOMER");
  const other = await principal("CUSTOMER");
  const order = await paidOrder(other.user._id);
  const response = await submitRefund(customer, order);
  assert.equal(response.status, 404);
  assert.equal(response.data.error.code, "ORDER_NOT_FOUND");
  assert.equal(await RefundRequest.countDocuments({}), 0);
});

test("unauthenticated refund requests return 401", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const response = await api("/refunds/request", {
    method: "POST",
    body: {
      orderId: order.id,
      requestedMinorUnits: 100,
      reason: "A valid refund reason",
      idempotencyKey: "unauthenticated-request",
    },
  });
  assert.equal(response.status, 401);
});

test("support cannot approve a refund and the denial is audited", async () => {
  const customer = await principal("CUSTOMER");
  const support = await principal("SUPPORT_AGENT");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order);
  const response = await api(
    `/refunds/${created.data.data.refundRequest.id}/approve`,
    {
      method: "POST",
      token: support.token,
      body: { expectedStatus: "NEEDS_REVIEW", idempotencyKey: "support-attempt" },
    },
  );
  assert.equal(response.status, 403);
  assert.equal(response.data.error.code, "FORBIDDEN");
  const audit = await AuditLog.findOne({ action: "REFUND_OPERATION_DENIED" }).lean();
  assert.equal(audit.actorId.toString(), support.user.id);
  assert.equal(audit.actorRole, "SUPPORT_AGENT");
  assert.equal(audit.outcome, "FAILURE");
});

test("nonexistent order is rejected", async () => {
  const customer = await principal("CUSTOMER");
  const response = await api("/refunds/request", {
    method: "POST",
    token: customer.token,
    body: {
      orderId: new mongoose.Types.ObjectId().toString(),
      requestedMinorUnits: 100,
      reason: "Order does not exist",
      idempotencyKey: "missing-order",
    },
  });
  assert.equal(response.status, 404);
  assert.equal(response.data.error.code, "ORDER_NOT_FOUND");
});

test("unpaid orders are ineligible and no refund is created", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id, {
    paidMinorUnits: 0,
    paymentStatus: "UNPAID",
  });
  const response = await submitRefund(customer, order);
  assert.equal(response.status, 201);
  assert.equal(response.data.data.refundRequest.status, "REJECTED");
  assert.equal(response.data.data.refundRequest.deterministicDecision.eligible, false);
  assert.ok(response.data.data.refundRequest.deterministicDecision.reasonCodes.includes("ORDER_UNPAID"));
  assert.equal(await Refund.countDocuments({}), 0);
});

test("cancelled order status is retained as a human-review reason instead of inventing policy", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id, { status: "CANCELLED" });
  const response = await submitRefund(customer, order);
  assert.equal(response.status, 201);
  assert.equal(response.data.data.refundRequest.deterministicDecision.eligible, true);
  assert.equal(response.data.data.refundRequest.deterministicDecision.requiresHumanReview, true);
  assert.ok(response.data.data.refundRequest.deterministicDecision.reasonCodes.includes("ORDER_STATUS_REQUIRES_REVIEW"));
});

test("zero and negative refund amounts fail Zod validation", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  for (const amount of [0, -1]) {
    const response = await submitRefund(customer, order, { amount });
    assert.equal(response.status, 400);
    assert.equal(response.data.error.code, "VALIDATION_ERROR");
  }
  assert.equal(await RefundRequest.countDocuments({}), 0);
});

test("amount exceeding the remaining refundable balance is rejected", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id, {
    paidMinorUnits: 1000,
  });
  const response = await submitRefund(customer, order, { amount: 1001 });
  assert.equal(response.status, 201);
  assert.equal(response.data.data.refundRequest.status, "REJECTED");
  assert.ok(response.data.data.refundRequest.deterministicDecision.reasonCodes.includes("AMOUNT_EXCEEDS_REMAINING"));
  assert.equal(response.data.data.refundRequest.deterministicDecision.remainingRefundableMinor, 1000);
});

test("partial refund execution increments only integer minor units", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const response = await requestAndApprove(customer, admin, order, 333, "partial");
  assert.equal(response.status, 201);
  assert.equal(response.data.data.refund.amountMinorUnits, 333);
  assert.equal(Number.isSafeInteger(response.data.data.refund.amountMinorUnits), true);
  const updatedOrder = await Order.findById(order._id);
  assert.equal(updatedOrder.refundedMinorUnits, 333);
  assert.equal(updatedOrder.paymentStatus, "PARTIALLY_REFUNDED");
});

test("full refund execution closes the paid balance", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const response = await requestAndApprove(customer, admin, order, 1000, "full");
  assert.equal(response.status, 201);
  assert.equal(response.data.data.refund.amountMinorUnits, 1000);
  const updatedOrder = await Order.findById(order._id);
  assert.equal(updatedOrder.refundedMinorUnits, 1000);
  assert.equal(updatedOrder.paymentStatus, "REFUNDED");
});

test("multiple partial refunds cannot exceed the paid limit", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const first = await requestAndApprove(customer, admin, order, 400, "partial-one");
  assert.equal(first.status, 201);
  const second = await requestAndApprove(customer, admin, order, 600, "partial-two");
  assert.equal(second.status, 201);
  assert.equal((await Order.findById(order._id)).refundedMinorUnits, 1000);
  const last = await submitRefund(customer, order, {
    amount: 1,
    key: "after-full-refund",
  });
  assert.equal(last.status, 201);
  assert.equal(last.data.data.refundRequest.status, "REJECTED");
  assert.ok(last.data.data.refundRequest.deterministicDecision.reasonCodes.includes("NO_REMAINING_BALANCE"));
});

test("same request idempotency key reuses the request and rejects a different payload", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const key = "request-idempotency-key";
  const first = await submitRefund(customer, order, { amount: 250, key });
  const retry = await submitRefund(customer, order, { amount: 250, key });
  assert.equal(first.status, 201);
  assert.equal(retry.status, 200);
  assert.equal(retry.data.data.reused, true);
  assert.equal(retry.data.data.refundRequest.id, first.data.data.refundRequest.id);

  const conflict = await submitRefund(customer, order, { amount: 300, key });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(await RefundRequest.countDocuments({}), 1);
});

test("a second active request for the order is prevented", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const first = await submitRefund(customer, order, { key: "active-first" });
  const second = await submitRefund(customer, order, { key: "active-second" });
  assert.equal(first.status, 201);
  assert.equal(second.status, 409);
  assert.equal(second.data.error.code, "ACTIVE_REFUND_EXISTS");
  assert.equal(await RefundRequest.countDocuments({ orderId: order._id }), 1);
});

test("concurrent request submissions produce one active request", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const results = await Promise.all([
    submitRefund(customer, order, { key: "concurrent-request-a" }),
    submitRefund(customer, order, { key: "concurrent-request-b" }),
  ]);
  assert.equal(results.filter((result) => result.status === 201).length, 1);
  assert.equal(results.filter((result) => result.status === 409).length, 1);
  assert.equal(await RefundRequest.countDocuments({ orderId: order._id, activeRefundOrderId: order._id }), 1);
});

test("execution retries with the same key return the existing simulated refund", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order, { amount: 400 });
  const id = created.data.data.refundRequest.id;
  const key = "execution-idempotency-key";
  const first = await approveRefund(admin, id, key);
  const retry = await approveRefund(admin, id, key);
  assert.equal(first.status, 201);
  assert.equal(retry.status, 200);
  assert.equal(retry.data.data.reused, true);
  assert.equal(first.data.data.refund.id, retry.data.data.refund.id);
  assert.equal(await Refund.countDocuments({ refundRequestId: id }), 1);
});

test("a different execution key cannot execute the same request twice", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order);
  const id = created.data.data.refundRequest.id;
  assert.equal((await approveRefund(admin, id, "execution-key-one")).status, 201);
  const retry = await approveRefund(admin, id, "execution-key-two");
  assert.equal(retry.status, 409);
  assert.equal(retry.data.error.code, "IDEMPOTENCY_KEY_REUSED");
  assert.equal(await Refund.countDocuments({ refundRequestId: id }), 1);
});

test("concurrent execution creates one refund and increments the order once", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order, { amount: 450 });
  const id = created.data.data.refundRequest.id;
  const key = "concurrent-execution-key";
  const results = await Promise.all([
    approveRefund(admin, id, key),
    approveRefund(admin, id, key),
  ]);
  assert.ok(
    results.every((result) => [200, 201, 409].includes(result.status)),
    JSON.stringify(results.map((result) => ({ status: result.status, error: result.data.error }))),
  );
  assert.equal(await Refund.countDocuments({ refundRequestId: id }), 1);
  assert.equal((await Order.findById(order._id)).refundedMinorUnits, 450);
});

test("eligibility is revalidated immediately before execution", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order, { amount: 500 });
  const id = created.data.data.refundRequest.id;
  await Order.updateOne(
    { _id: order._id },
    { $set: { paymentStatus: "UNPAID", paidMinorUnits: 0 } },
  );
  const response = await approveRefund(admin, id, "eligibility-changed");
  assert.equal(response.status, 409);
  assert.equal(response.data.error.code, "REFUND_NO_LONGER_ELIGIBLE");
  assert.equal(await Refund.countDocuments({ refundRequestId: id }), 0);
  assert.equal((await Order.findById(order._id)).refundedMinorUnits, 0);
});

test("client-supplied AI recommendations cannot override deterministic eligibility", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order);
  const response = await api(
    `/refunds/${created.data.data.refundRequest.id}/analyze`,
    {
      method: "POST",
      token: customer.token,
      body: {
        aiRecommendation: {
          recommendation: "FULL_REFUND",
          recommendedAmountMinor: 1000000,
        },
      },
    },
  );
  assert.equal(response.status, 400);
  const persisted = await RefundRequest.findById(created.data.data.refundRequest.id);
  assert.equal(persisted.deterministicDecision.approvedAmountMinor, 400);
  assert.equal("aiRecommendation" in persisted.toObject(), false);
});

test("failed AI workflow evidence does not block or change deterministic eligibility", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  await AIWorkflow.create({
    workflowType: "INVOICE_EXTRACTION",
    entityType: "INVOICE",
    entityId: new mongoose.Types.ObjectId(),
    submittedBy: customer.user._id,
    requestId: `failed-ai-${randomUUID()}`,
    promptVersion: "invoice-extraction.v1",
    status: "FAILED",
    errorCode: "PROVIDER_UNAVAILABLE",
  });
  const response = await submitRefund(customer, order, { amount: 300 });
  assert.equal(response.status, 201);
  assert.equal(response.data.data.refundRequest.deterministicDecision.eligible, true);
  assert.equal(response.data.data.refundRequest.deterministicDecision.approvedAmountMinor, 300);
  assert.deepEqual(response.data.data.refundRequest.deterministicDecision.reasonCodes.includes("ORDER_UNPAID"), false);
});

test("administrator can reject a refund requiring human review", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order);
  const response = await api(
    `/refunds/${created.data.data.refundRequest.id}/reject`,
    {
      method: "POST",
      token: admin.token,
      body: { expectedStatus: "NEEDS_REVIEW", reasonCode: "ADMIN_REJECTED" },
    },
  );
  assert.equal(response.status, 200);
  assert.equal(response.data.data.refundRequest.status, "REJECTED");
  assert.equal(response.data.data.refundRequest.reviewStatus, "REJECTED");
  assert.equal(response.data.data.refundRequest.reviewedBy, admin.user.id);
});

test("successful execution and denied access create safe audit events", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const other = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order, { amount: 200 });
  const denied = await api(
    `/refunds/${created.data.data.refundRequest.id}`,
    { token: other.token },
  );
  assert.equal(denied.status, 404);
  const executed = await approveRefund(
    admin,
    created.data.data.refundRequest.id,
    "audit-execution-key",
  );
  assert.equal(executed.status, 201);
  const events = await AuditLog.find({
    entityType: { $in: ["REFUND_REQUEST", "REFUND"] },
  }).lean();
  assert.ok(events.some((event) => event.action === "REFUND_REQUEST_CREATED"));
  assert.ok(events.some((event) => event.action === "REFUND_APPROVED" && event.outcome === "SUCCESS"));
  assert.ok(events.some((event) => event.action === "REFUND_EXECUTED" && event.outcome === "SUCCESS"));
  assert.ok(events.some((event) => event.action === "REFUND_OPERATION_DENIED" && event.outcome === "FAILURE"));
  assert.ok(events.every((event) => !JSON.stringify(event).includes("Product did not meet expectations")));
});

test("execution records are explicitly simulated and perform no real payment transfer", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const response = await requestAndApprove(customer, admin, order, 100, "simulated");
  assert.equal(response.status, 201);
  assert.equal(response.data.data.refund.simulated, true);
  assert.match(response.data.data.refund.simulatedProviderReference, /^SIM-/);
  assert.equal(response.data.data.refund.status, "COMPLETED");
  assert.equal((await Order.findById(order._id)).refundedMinorUnits, 100);
});

test("paid amount and completed refunds are checked using integer minor units", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id, { totalMinorUnits: 1001 });
  const first = await requestAndApprove(customer, admin, order, 333, "minor-one");
  const second = await requestAndApprove(customer, admin, order, 668, "minor-two");
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal((await Order.findById(order._id)).refundedMinorUnits, 1001);
  assert.equal(await Refund.aggregate([
    { $match: { orderId: order._id } },
    { $group: { _id: null, total: { $sum: "$amountMinorUnits" } } },
  ]).then((rows) => rows[0].total), 1001);
});

test("refund execution cannot exceed the current paid amount", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order, { amount: 1000 });
  await Order.updateOne({ _id: order._id }, { $set: { paidMinorUnits: 500 } });
  const response = await approveRefund(
    admin,
    created.data.data.refundRequest.id,
    "balance-reduced",
  );
  assert.equal(response.status, 409);
  assert.equal(await Refund.countDocuments({}), 0);
  assert.equal((await Order.findById(order._id)).refundedMinorUnits, 0);
});

test("customers cannot retrieve another customer's refund history", async () => {
  const owner = await principal("CUSTOMER");
  const other = await principal("CUSTOMER");
  const order = await paidOrder(owner.user._id);
  const created = await submitRefund(owner, order);
  const detail = await api(`/refunds/${created.data.data.refundRequest.id}`, {
    token: other.token,
  });
  const list = await api("/refunds", { token: other.token });
  assert.equal(detail.status, 404);
  assert.equal(list.status, 200);
  assert.equal(list.data.data.items.length, 0);
});

test("administrators can retrieve refund records", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order);
  const detail = await api(`/refunds/${created.data.data.refundRequest.id}`, {
    token: admin.token,
  });
  const list = await api("/refunds", { token: admin.token });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.data.refundRequest.id, created.data.data.refundRequest.id);
  assert.equal(list.data.data.items.length, 1);
});

test("assigned support can request and view a refund only for its assigned order", async () => {
  const customer = await principal("CUSTOMER");
  const support = await principal("SUPPORT_AGENT");
  const otherSupport = await principal("SUPPORT_AGENT");
  const otherCustomer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id, {
    supportAssigneeId: support.user._id,
  });
  const otherOrder = await paidOrder(otherCustomer.user._id, {
    supportAssigneeId: otherSupport.user._id,
  });
  const created = await submitRefund(customer, order, { token: support.token });
  const otherCreated = await submitRefund(otherCustomer, otherOrder);
  assert.equal(created.status, 201);
  const detail = await api(`/refunds/${created.data.data.refundRequest.id}`, {
    token: support.token,
  });
  const denied = await api(`/refunds/${created.data.data.refundRequest.id}`, {
    token: otherSupport.token,
  });
  const deniedList = await api(`/refunds?orderId=${otherOrder.id}`, {
    token: support.token,
  });
  assert.equal(detail.status, 200);
  assert.equal(denied.status, 404);
  assert.equal(deniedList.data.data.items.length, 0);
  assert.equal(otherCreated.status, 201);
});

test("database failure during refund insertion is compensated without a second refund", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order, { amount: 250 });
  const originalCreate = Refund.create;
  Refund.create = async () => {
    throw new Error("simulated persistence failure");
  };
  try {
    const response = await approveRefund(
      admin,
      created.data.data.refundRequest.id,
      "persistence-failure-key",
    );
    assert.equal(response.status, 503);
    assert.equal(response.data.error.code, "REFUND_EXECUTION_FAILED");
  } finally {
    Refund.create = originalCreate;
  }
  assert.equal((await Order.findById(order._id)).refundedMinorUnits, 0);
  assert.equal(await Refund.countDocuments({}), 0);
  const persisted = await RefundRequest.findById(created.data.data.refundRequest.id);
  assert.equal(persisted.status, "NEEDS_REVIEW");
  assert.equal(persisted.executionStatus, "NOT_STARTED");
  assert.ok(await AuditLog.exists({ action: "REFUND_EXECUTION_FAILED", outcome: "FAILURE" }));
});

test("execution revalidates the request state and rejects stale review status", async () => {
  const customer = await principal("CUSTOMER");
  const admin = await principal("ADMIN");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order);
  const response = await api(
    `/refunds/${created.data.data.refundRequest.id}/approve`,
    {
      method: "POST",
      token: admin.token,
      body: { expectedStatus: "PENDING", idempotencyKey: "wrong-expected-state" },
    },
  );
  assert.equal(response.status, 409);
  assert.equal(response.data.error.code, "REFUND_STATE_CONFLICT");
  assert.equal(await Refund.countDocuments({}), 0);
});

test("re-evaluation is deterministic and does not mutate order payment state", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const created = await submitRefund(customer, order, { amount: 250 });
  const before = await Order.findById(order._id).lean();
  const evaluated = await api(
    `/refunds/${created.data.data.refundRequest.id}/analyze`,
    { method: "POST", token: customer.token },
  );
  const afterOrder = await Order.findById(order._id).lean();
  assert.equal(evaluated.status, 200);
  assert.equal(evaluated.data.data.refundRequest.deterministicDecision.approvedAmountMinor, 250);
  assert.equal(afterOrder.paymentStatus, before.paymentStatus);
  assert.equal(afterOrder.refundedMinorUnits, before.refundedMinorUnits);
});

test("refund submission rejects client-supplied financial authority fields", async () => {
  const customer = await principal("CUSTOMER");
  const order = await paidOrder(customer.user._id);
  const response = await submitRefund(customer, order, {
    extra: {
      customerId: new mongoose.Types.ObjectId().toString(),
      approvedAmountMinor: 100000,
      eligible: true,
      role: "ADMIN",
    },
  });
  assert.equal(response.status, 400);
  assert.equal(response.data.error.code, "VALIDATION_ERROR");
  assert.equal(await RefundRequest.countDocuments({}), 0);
});

