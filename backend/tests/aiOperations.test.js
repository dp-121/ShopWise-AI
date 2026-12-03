import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { once } from "node:events";

const testMongoUri =
  process.env.SHOPWISE_TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/shopwise_ai_phase2_test";
if (new URL(testMongoUri).pathname.slice(1) !== "shopwise_ai_phase2_test") {
  throw new Error("AI operations tests may only use the shopwise_ai_phase2_test database.");
}

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = testMongoUri;
process.env.JWT_SECRET = "shopwise-phase-nine-test-secret-with-at-least-32-characters";
process.env.JWT_EXPIRES_IN = "1h";
process.env.BCRYPT_SALT_ROUNDS = "10";
process.env.AI_BUDGET_LIMIT_MINOR_UNITS = "100000";
process.env.AI_BUDGET_WARNING_MINOR_UNITS = "80000";
process.env.AI_BUDGET_CURRENCY = "USD";
process.env.AI_BUDGET_PERIOD = "monthly";
process.env.AI_ROUTES_JSON = "";

const [
  { default: mongoose },
  { default: app },
  { default: User },
  { default: AIWorkflow },
  { default: UsageLog },
  { default: BudgetPeriod },
  { default: BudgetReservation },
  { default: AIModelRoute },
  { default: AuditLog },
  { createAccessToken },
] = await Promise.all([
  import("mongoose"),
  import("../src/app.js"),
  import("../src/models/User.js"),
  import("../src/models/AIWorkflow.js"),
  import("../src/models/UsageLog.js"),
  import("../src/models/BudgetPeriod.js"),
  import("../src/models/BudgetReservation.js"),
  import("../src/models/AIModelRoute.js"),
  import("../src/models/AuditLog.js"),
  import("../src/utils/jwt.js"),
]);

let server;
let baseUrl;
let admin;
let customer;
let support;
let adminToken;
let customerToken;
let supportToken;

const today = new Date().toISOString().slice(0, 10);

before(async () => {
  await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 3000 });
  await mongoose.connection.dropDatabase();
  await Promise.all([
    User.init(),
    AIWorkflow.init(),
    UsageLog.init(),
    BudgetPeriod.init(),
    BudgetReservation.init(),
    AIModelRoute.init(),
    AuditLog.init(),
  ]);
  [admin, customer, support] = await Promise.all([
    User.create({
      name: "Operations Admin",
      email: "phase9-admin@example.test",
      passwordHash: "not-used-by-token-tests",
      role: "ADMIN",
    }),
    User.create({
      name: "Operations Customer",
      email: "phase9-customer@example.test",
      passwordHash: "not-used-by-token-tests",
      role: "CUSTOMER",
    }),
    User.create({
      name: "Operations Support",
      email: "phase9-support@example.test",
      passwordHash: "not-used-by-token-tests",
      role: "SUPPORT_AGENT",
    }),
  ]);
  adminToken = createAccessToken(admin.id);
  customerToken = createAccessToken(customer.id);
  supportToken = createAccessToken(support.id);

  server = app.listen(0);
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

beforeEach(async () => {
  await Promise.all([
    AIWorkflow.deleteMany({}),
    UsageLog.deleteMany({}),
    BudgetPeriod.deleteMany({}),
    BudgetReservation.deleteMany({}),
    AIModelRoute.deleteMany({}),
    AuditLog.collection.deleteMany({}),
  ]);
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

async function request(path, { method = "GET", token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json() };
}

async function createWorkflow({
  workflowType = "COMPLAINT_CLASSIFICATION",
  status = "SUCCEEDED",
  createdAt = new Date(),
  selectedRoute = {
    provider: "GEMINI",
    modelIdentifier: "gemini-test-model",
    routeRole: "PRIMARY",
    verifiedAvailableAt: new Date(Date.now() - 1000),
  },
  primaryResult = { category: "DELIVERY" },
  verificationResult = null,
  agreement = "NOT_REQUIRED",
  retryCount = 0,
  budgetDecision = "RECONCILED",
  errorCode = null,
} = {}) {
  return AIWorkflow.create({
    workflowType,
    entityType: "COMPLAINT",
    entityId: new mongoose.Types.ObjectId(),
    submittedBy: customer._id,
    requestId: `phase9-${new mongoose.Types.ObjectId()}`,
    promptVersion: "test.v1",
    status,
    selectedRoute,
    primaryResult,
    verificationResult,
    agreement,
    retryCount,
    budgetDecision,
    errorCode,
    createdAt,
  });
}

async function createUsage(workflow, overrides = {}) {
  const providerAttemptId = overrides.providerAttemptId || `attempt-${new mongoose.Types.ObjectId()}`;
  const usage = await UsageLog.create({
    workflowId: workflow._id,
    requestId: workflow.requestId,
    providerAttemptId,
    taskType: workflow.workflowType,
    provider: "GEMINI",
    modelIdentifier: "gemini-test-model",
    routeRole: "PRIMARY",
    attemptNumber: 1,
    outcome: "SUCCESS",
    inputTokens: 10,
    outputTokens: 5,
    totalTokens: 15,
    usageSource: "PROVIDER_REPORTED",
    estimatedCostMinorUnits: 20,
    costMinorUnits: 4,
    costSource: "PROVIDER_USAGE",
    currency: "USD",
    ...overrides,
  });
  return usage;
}

async function createAudit(overrides = {}) {
  return AuditLog.create({
    actorId: admin._id,
    actorRole: "ADMIN",
    action: "AI_WORKFLOW_COMPLETED",
    entityType: "AI_WORKFLOW",
    entityId: new mongoose.Types.ObjectId(),
    outcome: "SUCCESS",
    requestId: `audit-${new mongoose.Types.ObjectId()}`,
    metadata: {},
    ...overrides,
  });
}

test("AI operations and audit endpoints require ADMIN access", async () => {
  const adminOnlyPaths = [
    "/ai/operations/summary",
    "/ai/operations/workflows",
    "/ai/operations/routes",
    "/ai/operations/reservations",
    "/ai/usage",
    "/ai/budget",
    "/audit",
  ];

  for (const path of adminOnlyPaths) {
    assert.equal((await request(path)).status, 401, `${path} requires authentication`);
    assert.equal(
      (await request(path, { token: customerToken })).status,
      403,
      `CUSTOMER cannot access ${path}`,
    );
    assert.equal(
      (await request(path, { token: supportToken })).status,
      403,
      `SUPPORT_AGENT cannot access ${path}`,
    );
    assert.equal(
      (await request(path, { token: adminToken })).status,
      200,
      `ADMIN can access ${path}`,
    );
  }
});

test("workflow explorer paginates and filters by type, status, and UTC date range", async () => {
  await Promise.all([
    createWorkflow({ status: "FAILED", errorCode: "PROVIDER_TIMEOUT" }),
    createWorkflow({ status: "FAILED", errorCode: "PROVIDER_SERVER_ERROR" }),
    createWorkflow({ status: "SUCCEEDED" }),
    createWorkflow({ workflowType: "INVOICE_EXTRACTION", status: "FAILED" }),
  ]);

  const firstPage = await request(
    `/ai/operations/workflows?workflowType=COMPLAINT_CLASSIFICATION&status=FAILED&from=${today}&to=${today}&page=1&limit=1`,
    { token: adminToken },
  );
  assert.equal(firstPage.status, 200);
  assert.equal(firstPage.data.data.items.length, 1);
  assert.equal(firstPage.data.data.pagination.total, 2);
  assert.equal(firstPage.data.data.pagination.pages, 2);
  assert.equal(firstPage.data.data.items[0].status, "FAILED");
  assert.equal("primaryResult" in firstPage.data.data.items[0], false);
  assert.equal("verificationResult" in firstPage.data.data.items[0], false);

  const secondPage = await request(
    `/ai/operations/workflows?workflowType=COMPLAINT_CLASSIFICATION&status=FAILED&from=${today}&to=${today}&page=2&limit=1`,
    { token: adminToken },
  );
  assert.equal(secondPage.status, 200);
  assert.notEqual(firstPage.data.data.items[0].id, secondPage.data.data.items[0].id);
  assert.equal(
    (
      await request("/ai/operations/workflows?from=2026-02-31&to=2026-03-01", {
        token: adminToken,
      })
    ).status,
    400,
  );
});

test("workflow detail reports attempts, reservations, and safe audit events only", async () => {
  const workflow = await createWorkflow({
    status: "NEEDS_REVIEW",
    selectedRoute: {
      provider: "OPENROUTER",
      modelIdentifier: "verified-fallback",
      routeRole: "FALLBACK",
      verifiedAvailableAt: new Date(Date.now() - 1000),
    },
    primaryResult: {
      classification: "DELIVERY",
      rawComplaintText: "private complaint text",
    },
    verificationResult: {
      rawInvoiceText: "private invoice text",
      accessToken: "test-token-secret",
    },
    agreement: "DISAGREEMENT",
    retryCount: 2,
  });
  const failedAttempt = await createUsage(workflow, {
    providerAttemptId: "phase9-primary-attempt",
    routeRole: "PRIMARY",
    attemptNumber: 1,
    outcome: "FAILED",
    errorCategory: "PROVIDER_TIMEOUT",
    costSource: "BOUNDED_ESTIMATE",
    costMinorUnits: 20,
  });
  await createUsage(workflow, {
    providerAttemptId: "phase9-fallback-attempt",
    provider: "OPENROUTER",
    modelIdentifier: "verified-fallback",
    routeRole: "FALLBACK",
    attemptNumber: 1,
    outcome: "SUCCESS",
  });
  await BudgetReservation.create({
    reservationId: "phase9-primary-reservation",
    providerAttemptId: failedAttempt.providerAttemptId,
    workflowId: workflow._id,
    taskType: workflow.workflowType,
    provider: "GEMINI",
    modelIdentifier: "gemini-test-model",
    routeRole: "PRIMARY",
    attemptNumber: 1,
    requestId: workflow.requestId,
    periodKey: "2026-12",
    estimatedCostMinorUnits: 20,
    actualCostMinorUnits: 20,
    committedMinorUnits: 20,
    releasedMinorUnits: 0,
    status: "COMMITTED",
    reconciliationStatus: "COMMITTED",
    expiresAt: new Date(Date.now() + 60000),
    currency: "USD",
  });
  await createAudit({
    action: "AI_PROVIDER_ATTEMPT",
    entityId: workflow._id,
    metadata: {
      providerAttemptId: failedAttempt.providerAttemptId,
      routeRole: "PRIMARY",
      errorCategory: "PROVIDER_TIMEOUT",
      rawComplaintText: "private complaint text",
      apiKey: "test-key",
    },
  });

  const response = await request(`/ai/operations/workflows/${workflow.id}`, {
    token: adminToken,
  });
  assert.equal(response.status, 200);
  assert.equal(response.data.data.primaryResultStatus, "AVAILABLE");
  assert.equal(response.data.data.verificationResultStatus, "AVAILABLE");
  assert.equal(response.data.data.selectedRoute.routeRole, "FALLBACK");
  assert.deepEqual(
    response.data.data.providerAttempts.map((attempt) => attempt.routeRole),
    ["PRIMARY", "FALLBACK"],
  );
  assert.equal(response.data.data.budgetReservations[0].status, "COMMITTED");
  assert.equal(response.data.data.auditEvents[0].metadata.routeRole, "PRIMARY");
  const serialized = JSON.stringify(response.data);
  for (const privateValue of [
    "private complaint text",
    "private invoice text",
    "test-token-secret",
    "test-key",
  ]) {
    assert.equal(serialized.includes(privateValue), false);
  }
  assert.equal("primaryResult" in response.data.data, false);
  assert.equal("verificationResult" in response.data.data, false);
});

test("workflow details are unavailable to customers and support agents", async () => {
  const workflow = await createWorkflow();
  for (const token of [customerToken, supportToken]) {
    assert.equal(
      (
        await request(`/ai/operations/workflows/${workflow.id}`, { token })
      ).status,
      403,
    );
  }
  assert.equal(
    (
      await request(`/ai/operations/workflows/${new mongoose.Types.ObjectId()}`, {
        token: adminToken,
      })
    ).status,
    404,
  );
});

test("AI summary totals reflect persisted workflows and provider usage", async () => {
  const success = await createWorkflow({ status: "SUCCEEDED" });
  const failed = await createWorkflow({
    status: "FAILED",
    errorCode: "PROVIDER_TIMEOUT",
  });
  const review = await createWorkflow({
    status: "NEEDS_REVIEW",
    agreement: "NEEDS_REVIEW",
  });
  await createUsage(success, {
    inputTokens: 100,
    outputTokens: 25,
    totalTokens: 125,
    estimatedCostMinorUnits: 30,
    costMinorUnits: 6,
  });
  await createUsage(failed, {
    outcome: "FAILED",
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    usageSource: "UNAVAILABLE",
    estimatedCostMinorUnits: 30,
    costMinorUnits: 30,
    costSource: "BOUNDED_ESTIMATE",
    errorCategory: "PROVIDER_TIMEOUT",
  });
  await createWorkflow({ status: "NEEDS_REVIEW" }).then((blocked) =>
    createUsage(blocked, {
      outcome: "BLOCKED",
      inputTokens: null,
      outputTokens: null,
      totalTokens: null,
      usageSource: "UNAVAILABLE",
      estimatedCostMinorUnits: 0,
      costMinorUnits: null,
      costSource: "UNAVAILABLE",
      errorCategory: "AI_BUDGET_EXCEEDED",
    }),
  );

  const response = await request(
    `/ai/operations/summary?from=${today}&to=${today}`,
    { token: adminToken },
  );
  assert.equal(response.status, 200);
  const summary = response.data.data;
  assert.equal(summary.workflows.total, 4);
  assert.equal(summary.workflows.succeeded, 1);
  assert.equal(summary.workflows.failed, 1);
  assert.equal(summary.workflows.needsReview, 2);
  assert.equal(summary.usageTotals[0].inputTokens, 100);
  assert.equal(summary.usageTotals[0].outputTokens, 25);
  assert.equal(summary.usageTotals[0].unknownTokenAttempts, 2);
  assert.equal(summary.usageTotals[0].reservedEstimateMinorUnits, 60);
  assert.equal(summary.usageTotals[0].usageDerivedCostMinorUnits, 6);
  assert.equal(summary.usageTotals[0].boundedEstimateMinorUnits, 30);
  assert.equal(summary.usageTotals[0].unavailablePricingAttempts, 1);
  assert.equal(summary.period.timeZone, "UTC");
  assert.equal(summary.providerModelUsage[0].provider, "GEMINI");
});

test("failed workflow records do not prevent dashboard summary from loading", async () => {
  const workflow = await createWorkflow({
    status: "FAILED",
    errorCode: "PROVIDER_SERVER_ERROR",
    primaryResult: null,
  });
  await createUsage(workflow, {
    outcome: "FAILED",
    inputTokens: null,
    outputTokens: null,
    totalTokens: null,
    usageSource: "UNAVAILABLE",
    costMinorUnits: null,
    costSource: "UNAVAILABLE",
    errorCategory: "PROVIDER_SERVER_ERROR",
  });

  const response = await request(
    `/ai/operations/summary?from=${today}&to=${today}`,
    { token: adminToken },
  );
  assert.equal(response.status, 200);
  assert.equal(response.data.data.workflows.failed, 1);
  assert.equal(response.data.data.usageTotals[0].unavailablePricingAttempts, 1);
});

test("empty date ranges return empty persisted metrics without sample data", async () => {
  const response = await request(
    "/ai/operations/summary?from=2099-01-01&to=2099-01-02",
    { token: adminToken },
  );
  assert.equal(response.status, 200);
  assert.equal(response.data.data.workflows.total, 0);
  assert.deepEqual(response.data.data.usageTotals, []);
  assert.deepEqual(response.data.data.providerModelUsage, []);
  assert.deepEqual(response.data.data.recentWorkflows, []);

  const workflows = await request(
    "/ai/operations/workflows?from=2099-01-01&to=2099-01-02",
    { token: adminToken },
  );
  assert.equal(workflows.status, 200);
  assert.equal(workflows.data.data.pagination.total, 0);
  assert.deepEqual(workflows.data.data.items, []);
});

test("route monitoring shows database routes and configured pricing without health claims", async () => {
  const routeRecord = (routeRole, provider, priority) => ({
    taskType: "COMPLAINT_CLASSIFICATION",
    provider,
    modelIdentifier: `${provider.toLowerCase()}-verified`,
    routeRole,
    temperature: 0,
    maxOutputTokens: 128,
    timeoutMs: 2000,
    retryLimit: 1,
    repairLimit: 1,
    safetyReserveBasisPoints: 12000,
    pricing: {
      inputMinorUnitsPerMillionTokens: 1000,
      outputMinorUnitsPerMillionTokens: 2000,
    },
    verifiedAvailableAt: new Date(Date.now() - 1000),
    enabled: true,
    priority,
  });
  await AIModelRoute.create([
    routeRecord("PRIMARY", "GEMINI", 0),
    routeRecord("VERIFIER", "GROQ", 0),
    routeRecord("FALLBACK", "OPENROUTER", 0),
  ]);

  const response = await request("/ai/operations/routes", { token: adminToken });
  assert.equal(response.status, 200);
  const complaintRoute = response.data.data.find(
    (route) => route.taskType === "COMPLAINT_CLASSIFICATION",
  );
  assert.equal(complaintRoute.source, "DATABASE");
  assert.equal(complaintRoute.configured, true);
  assert.deepEqual(
    complaintRoute.routes.map((route) => route.routeRole).sort(),
    ["FALLBACK", "PRIMARY", "VERIFIER"],
  );
  assert.ok(complaintRoute.routes.every((route) => route.pricingAvailable));
  assert.ok(complaintRoute.routes.every((route) => route.currency === "USD"));
  assert.equal(JSON.stringify(response.data).includes("apiKey"), false);
  assert.equal(JSON.stringify(response.data).toLowerCase().includes("health"), false);
});

test("missing route pricing/configuration is reported as unavailable rather than invented", async () => {
  const response = await request("/ai/operations/routes", { token: adminToken });
  assert.equal(response.status, 200);
  assert.equal(response.data.data.length, 3);
  assert.ok(
    response.data.data.every(
      (route) =>
        route.configured === false &&
        route.configurationError === "AI_ROUTE_NOT_CONFIGURED" &&
        route.routes.length === 0,
    ),
  );
});

test("budget summary matches persisted period accounting and recent reservations", async () => {
  const workflow = await createWorkflow();
  const usage = await createUsage(workflow, {
    estimatedCostMinorUnits: 100,
    costMinorUnits: 40,
  });
  const now = new Date();
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const periodKey = periodStart.toISOString().slice(0, 7);
  await BudgetPeriod.create({
    periodKey,
    periodStart,
    periodEnd,
    configuredLimitMinorUnits: 2000,
    warningThresholdMinorUnits: 1600,
    committedMinorUnits: 40,
    reservedMinorUnits: 60,
    currency: "USD",
    activeReservations: [
      {
        reservationId: "phase9-active-reservation",
        estimatedCostMinorUnits: 60,
        expiresAt: new Date(Date.now() + 60000),
      },
    ],
  });
  await BudgetReservation.create({
    reservationId: "phase9-active-reservation",
    providerAttemptId: usage.providerAttemptId,
    workflowId: workflow._id,
    taskType: workflow.workflowType,
    provider: "GEMINI",
    modelIdentifier: "gemini-test-model",
    routeRole: "PRIMARY",
    attemptNumber: 1,
    requestId: workflow.requestId,
    periodKey,
    estimatedCostMinorUnits: 100,
    actualCostMinorUnits: 40,
    committedMinorUnits: 40,
    releasedMinorUnits: 0,
    status: "CALLING",
    expiresAt: new Date(Date.now() + 60000),
    currency: "USD",
  });

  const response = await request("/ai/budget", { token: adminToken });
  assert.equal(response.status, 200);
  assert.equal(response.data.data.committedMinorUnits, 40);
  assert.equal(response.data.data.reservedMinorUnits, 60);
  assert.equal(response.data.data.remainingMinorUnits, 1900);
  assert.equal(response.data.data.activeReservationCount, 1);

  const reservations = await request("/ai/operations/reservations?limit=5", {
    token: adminToken,
  });
  assert.equal(reservations.status, 200);
  assert.equal(reservations.data.data.items.length, 1);
  assert.equal(reservations.data.data.items[0].releasedMinorUnits, 0);
});

test("audit explorer paginates, filters, and returns only safe metadata", async () => {
  await createAudit({
    action: "AI_PROVIDER_ATTEMPT",
    metadata: {
      provider: "GEMINI",
      modelIdentifier: "verified-model",
      errorCategory: "PROVIDER_TIMEOUT",
      rawComplaintText: "private complaint content",
      authorization: "Bearer secret-token",
    },
  });
  await createAudit({
    action: "AI_PROVIDER_ATTEMPT",
    outcome: "FAILURE",
    metadata: { provider: "GROQ", errorCode: "PROVIDER_TIMEOUT" },
  });
  await createAudit({
    action: "REFUND_EXECUTED",
    entityType: "REFUND",
    outcome: "SUCCESS",
  });

  const response = await request(
    `/audit?action=AI_PROVIDER_ATTEMPT&outcome=FAILURE&actorId=${admin.id}&from=${today}&to=${today}&page=1&limit=1`,
    { token: adminToken },
  );
  assert.equal(response.status, 200);
  assert.equal(response.data.data.items.length, 1);
  assert.equal(response.data.data.pagination.total, 1);
  assert.equal(response.data.data.items[0].actorRole, "ADMIN");
  assert.equal(response.data.data.items[0].metadata.errorCode, "PROVIDER_TIMEOUT");
  const serialized = JSON.stringify(response.data);
  assert.equal(serialized.includes("private complaint content"), false);
  assert.equal(serialized.includes("secret-token"), false);

  const firstPage = await request(
    "/audit?entityType=AI_WORKFLOW&page=1&limit=1",
    { token: adminToken },
  );
  const secondPage = await request(
    "/audit?entityType=AI_WORKFLOW&page=2&limit=1",
    { token: adminToken },
  );
  assert.equal(firstPage.data.data.pagination.total, 2);
  assert.equal(firstPage.data.data.pagination.pages, 2);
  assert.notEqual(
    firstPage.data.data.items[0].id,
    secondPage.data.data.items[0].id,
  );

  const entity = await request(
    `/audit/entity/AI_WORKFLOW/${response.data.data.items[0].entityId}`,
    { token: adminToken },
  );
  assert.equal(entity.status, 200);
  assert.ok(Array.isArray(entity.data.data.items));
});

test("audit endpoints are read-only and audit records remain immutable", async () => {
  const event = await createAudit();
  assert.equal(
    (await request("/audit", { method: "POST", token: adminToken, body: {} }))
      .status,
    404,
  );
  assert.equal(
    (
      await request(`/audit/${event.id}`, {
        method: "PATCH",
        token: adminToken,
        body: { outcome: "FAILURE" },
      })
    ).status,
    404,
  );
  assert.equal(
    (await request(`/audit/${event.id}`, { method: "DELETE", token: adminToken }))
      .status,
    404,
  );
  await assert.rejects(
    AuditLog.updateOne({ _id: event._id }, { $set: { outcome: "FAILURE" } }),
  );
  assert.equal(await AuditLog.countDocuments({}), 1);
});
