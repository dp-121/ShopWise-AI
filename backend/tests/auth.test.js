import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcrypt";
import { once } from "node:events";
import jwt from "jsonwebtoken";

const testMongoUri =
  process.env.SHOPWISE_TEST_MONGODB_URI ||
  "mongodb://127.0.0.1:27017/shopwise_ai_phase2_test";
const testDatabaseName = new URL(testMongoUri).pathname.slice(1);

if (testDatabaseName !== "shopwise_ai_phase2_test") {
  throw new Error("Authentication tests may only use the shopwise_ai_phase2_test database.");
}

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = testMongoUri;
process.env.JWT_SECRET = "shopwise-phase-two-test-secret-with-at-least-32-characters";
process.env.JWT_EXPIRES_IN = "1h";
process.env.BCRYPT_SALT_ROUNDS = "10";
process.env.INVOICE_ALLOW_TEXT = "true";
process.env.INVOICE_MAX_FILE_SIZE_BYTES = "2048";
process.env.INVOICE_MAX_EXTRACTED_TEXT_LENGTH = "1000";
process.env.INVOICE_MAX_PDF_PAGES = "1";
const testUploadDir = await mkdtemp(join(tmpdir(), "shopwise-invoice-test-"));
process.env.INVOICE_UPLOAD_DIR = testUploadDir;
const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l1sAAAAASUVORK5CYII=",
  "base64",
);

const [
  { default: mongoose },
  { default: app },
  { default: User },
  { default: Product },
  { default: Order },
  { default: Complaint },
  { default: Invoice },
  { default: AuditLog },
  { createAccessToken },
  { supportsMongoTransactions },
  { removeInvoiceFile },
] = await Promise.all([
  import("mongoose"),
  import("../src/app.js"),
  import("../src/models/User.js"),
  import("../src/models/Product.js"),
  import("../src/models/Order.js"),
  import("../src/models/Complaint.js"),
  import("../src/models/Invoice.js"),
  import("../src/models/AuditLog.js"),
  import("../src/utils/jwt.js"),
  import("../src/utils/mongoTransactions.js"),
  import("../src/services/invoice/storage.service.js"),
]);

let server;
let baseUrl;

before(async () => {
  await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 3000 });
  await Promise.all([
    User.init(),
    Product.init(),
    Order.init(),
    Complaint.init(),
    Invoice.init(),
    AuditLog.init(),
  ]);
  server = app.listen(0);
  await once(server, "listening");
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(async () => {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
  try {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  } finally {
    await rm(testUploadDir, { recursive: true, force: true });
  }
});

async function request(path, { method = "GET", body, token, authorization, origin } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...(origin ? { origin } : {}),
      ...(authorization !== undefined
        ? { authorization }
        : token
          ? { authorization: `Bearer ${token}` }
          : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  return {
    status: response.status,
    data: await response.json(),
  };
}

async function requestMultipart(
  path,
  {
    fields = {},
    filename = "test-invoice.png",
    mimeType = "image/png",
    bytes,
    token,
    includeFile = true,
  } = {},
) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  if (includeFile) {
    form.append(
      "file",
      new Blob([bytes || onePixelPng], {
        type: mimeType,
      }),
      filename,
    );
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: form,
  });
  return {
    status: response.status,
    data: await response.json(),
  };
}

async function requestMultipartWithUnsafeFilename(path, token, filename) {
  const boundary = "shopwise-test-boundary";
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
    ),
    onePixelPng,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const response = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    body,
  });
  return { status: response.status, data: await response.json() };
}

function createPdf(pageTexts) {
  const pageObjectIds = pageTexts.map((_text, index) => 3 + index * 2);
  const fontObjectId = 3 + pageTexts.length * 2;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageTexts.length} >>\nendobj\n`,
  ];

  for (const [index, text] of pageTexts.entries()) {
    const pageId = pageObjectIds[index];
    const contentId = pageId + 1;
    const textStream = `BT /F1 18 Tf 20 100 Td (${text}) Tj ET`;
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 30000 144] /Resources << /Font << /F1 ${fontObjectId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(textStream)} >>\nstream\n${textStream}\nendstream\nendobj\n`,
    );
  }
  objects.push(`${fontObjectId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(document));
    document += object;
  }
  const xrefOffset = Buffer.byteLength(document);
  document += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  document += offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  document += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(document, "ascii");
}

function createMinimalPdf() {
  return createPdf(["ShopWise test invoice"]);
}

async function createPrincipal(role, email) {
  const user = await User.create({
    name: `${role} Test User`,
    email,
    passwordHash: await bcrypt.hash("Phase3-test-password-123", 10),
    role,
  });
  return { user, token: createAccessToken(user.id) };
}

function productInput(overrides = {}) {
  return {
    name: "Test desk lamp",
    description: "A durable test product for the ShopWise catalog.",
    sku: "TEST-LAMP-01",
    priceMinorUnits: 1299,
    currency: "INR",
    stockQuantity: 10,
    category: "Home",
    ...overrides,
  };
}

test("existing liveness and readiness endpoints remain available", async () => {
  const health = await request("/health");
  assert.equal(health.status, 200);
  assert.equal(health.data.data.status, "ok");
  assert.equal(health.data.data.database.connected, true);

  const readiness = await request("/ready");
  assert.equal(readiness.status, 200);
  assert.equal(readiness.data.data.status, "ready");
});

test("registration, login, current profile, and stateless logout are secure", async () => {
  const injectedRole = await request("/auth/register", {
    method: "POST",
    body: {
      name: "Test Customer",
      email: "customer@example.test",
      password: "A-strong-password-123",
      role: "ADMIN",
    },
  });

  assert.equal(injectedRole.status, 400);
  assert.equal(injectedRole.data.error.code, "VALIDATION_ERROR");
  assert.equal(JSON.stringify(injectedRole.data).includes("A-strong-password-123"), false);

  const invalidPassword = await request("/auth/register", {
    method: "POST",
    body: {
      name: "Test Customer",
      email: "customer@example.test",
      password: "short",
    },
  });
  assert.equal(invalidPassword.status, 400);

  const registration = await request("/auth/register", {
    method: "POST",
    body: {
      name: "Test Customer",
      email: "Customer@Example.Test",
      password: "A-strong-password-123",
      phone: "555-0100",
    },
  });
  assert.equal(registration.status, 201);
  assert.equal(registration.data.data.user.role, "CUSTOMER");
  assert.equal(registration.data.data.user.email, "customer@example.test");
  assert.equal("passwordHash" in registration.data.data.user, false);

  const user = await User.findOne({ email: "customer@example.test" }).select("+passwordHash");
  assert.notEqual(user.passwordHash, "A-strong-password-123");
  assert.equal(await bcrypt.compare("A-strong-password-123", user.passwordHash), true);

  const duplicate = await request("/auth/register", {
    method: "POST",
    body: {
      name: "Another Customer",
      email: "customer@example.test",
      password: "A-strong-password-123",
    },
  });
  assert.equal(duplicate.status, 409);

  const wrongPassword = await request("/auth/login", {
    method: "POST",
    body: { email: "customer@example.test", password: "incorrect-password" },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.data.error.code, "INVALID_CREDENTIALS");

  const missingAccount = await request("/auth/login", {
    method: "POST",
    body: { email: "missing@example.test", password: "incorrect-password" },
  });
  assert.equal(missingAccount.status, wrongPassword.status);
  assert.equal(missingAccount.data.error.code, wrongPassword.data.error.code);

  const login = await request("/auth/login", {
    method: "POST",
    body: { email: "CUSTOMER@example.test", password: "A-strong-password-123" },
  });
  assert.equal(login.status, 200);
  assert.ok(login.data.data.token);

  const profile = await request("/auth/me", { token: login.data.data.token });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.data.user.role, "CUSTOMER");
  assert.equal("passwordHash" in profile.data.data.user, false);

  const missingToken = await request("/auth/me");
  assert.equal(missingToken.status, 401);

  const malformedAuthorizationHeaders = [
    "Basic token",
    "Bearer ",
    "Bearer valid-token extra",
  ];

  for (const authorization of malformedAuthorizationHeaders) {
    const response = await request("/auth/me", { authorization });
    assert.equal(response.status, 401, `Expected 401 for Authorization: ${authorization}`);
  }

  const invalidToken = await request("/auth/me", { token: "not-a-valid-token" });
  assert.equal(invalidToken.status, 401);

  const expiredToken = jwt.sign(
    { sub: user.id, exp: Math.floor(Date.now() / 1000) - 60 },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      issuer: "shopwise-ai-api",
      audience: "shopwise-ai-client",
    },
  );
  assert.equal((await request("/auth/me", { token: expiredToken })).status, 401);

  const invalidSignatureToken = jwt.sign(
    { sub: user.id },
    "different-shopwise-test-secret-with-at-least-32-characters",
    {
      algorithm: "HS256",
      issuer: "shopwise-ai-api",
      audience: "shopwise-ai-client",
      expiresIn: "1h",
    },
  );
  assert.equal((await request("/auth/me", { token: invalidSignatureToken })).status, 401);

  const forgedRoleToken = jwt.sign(
    { sub: user.id, role: "ADMIN" },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      issuer: "shopwise-ai-api",
      audience: "shopwise-ai-client",
      expiresIn: "1h",
    },
  );
  const forgedRoleProfile = await request("/auth/me", { token: forgedRoleToken });
  assert.equal(forgedRoleProfile.status, 200);
  assert.equal(forgedRoleProfile.data.data.user.role, "CUSTOMER");

  const logout = await request("/auth/logout", {
    method: "POST",
    token: login.data.data.token,
  });
  assert.equal(logout.status, 200);
  assert.equal((await request("/auth/me", { token: login.data.data.token })).status, 200);

  await User.updateOne({ _id: user.id }, { $set: { isActive: false } });
  const inactiveProfile = await request("/auth/me", { token: login.data.data.token });
  assert.equal(inactiveProfile.status, 401);

  const inactiveLogin = await request("/auth/login", {
    method: "POST",
    body: { email: "customer@example.test", password: "A-strong-password-123" },
  });
  assert.equal(inactiveLogin.status, 401);
  assert.equal(inactiveLogin.data.error.code, "INVALID_CREDENTIALS");
  assert.equal(inactiveLogin.data.error.code, wrongPassword.data.error.code);
});

test("ADMIN password login issues an authenticated ADMIN session", async () => {
  const email = "admin-login@example.test";
  const password = "Admin-test-password-123";
  await User.create({
    name: "Admin Login Test",
    email,
    passwordHash: await bcrypt.hash(password, 10),
    role: "ADMIN",
  });

  const login = await request("/auth/login", {
    method: "POST",
    body: { email: email.toUpperCase(), password },
  });

  assert.equal(login.status, 200);
  assert.equal(login.data.data.user.role, "ADMIN");
  assert.ok(login.data.data.token);

  const profile = await request("/auth/me", { token: login.data.data.token });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.data.user.role, "ADMIN");
});

test("access tokens with an invalid issuer or audience are rejected", async () => {
  const { user } = await createPrincipal("CUSTOMER", "invalid-claims@example.com");
  const wrongIssuer = jwt.sign(
    { sub: user.id },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      issuer: "untrusted-issuer",
      audience: "shopwise-ai-client",
      expiresIn: "1h",
    },
  );
  const wrongAudience = jwt.sign(
    { sub: user.id },
    process.env.JWT_SECRET,
    {
      algorithm: "HS256",
      issuer: "shopwise-ai-api",
      audience: "untrusted-client",
      expiresIn: "1h",
    },
  );

  for (const token of [wrongIssuer, wrongAudience]) {
    const response = await request("/auth/me", { token });
    assert.equal(response.status, 401);
    assert.equal(response.data.error.code, "INVALID_TOKEN");
  }
});

test("empty role dashboards return complete status maps and no recent activity assumptions", async () => {
  const customer = await createPrincipal(
    "CUSTOMER",
    "dashboard-empty-customer@example.test",
  );
  const support = await createPrincipal(
    "SUPPORT_AGENT",
    "dashboard-empty-support@example.test",
  );

  const customerDashboard = await request("/dashboard/me", {
    token: customer.token,
  });
  assert.equal(customerDashboard.status, 200);
  assert.equal(customerDashboard.data.data.totalOrders, 0);
  assert.equal(customerDashboard.data.data.totalComplaints, 0);
  assert.deepEqual(
    customerDashboard.data.data.ordersByStatus,
    {
      PENDING: 0,
      CONFIRMED: 0,
      PROCESSING: 0,
      SHIPPED: 0,
      DELIVERED: 0,
      CANCELLED: 0,
    },
  );
  assert.deepEqual(
    customerDashboard.data.data.complaintsByStatus,
    {
      OPEN: 0,
      IN_PROGRESS: 0,
      RESOLVED: 0,
      CLOSED: 0,
    },
  );

  const supportDashboard = await request("/dashboard/me", {
    token: support.token,
  });
  assert.equal(supportDashboard.status, 200);
  assert.equal(supportDashboard.data.data.totalOrders, 0);
  assert.equal(supportDashboard.data.data.totalComplaints, 0);
  assert.equal(Array.isArray(supportDashboard.data.data.recentActivity), false);
});

test("deleted accounts can no longer use previously issued tokens", async () => {
  const registration = await request("/auth/register", {
    method: "POST",
    body: {
      name: "Deleted Customer",
      email: "deleted@example.test",
      password: "A-strong-password-456",
    },
  });
  assert.equal(registration.status, 201);

  const token = registration.data.data.token;
  const userId = registration.data.data.user.id;
  assert.equal((await request("/auth/me", { token })).status, 200);

  await User.deleteOne({ _id: userId });
  assert.equal((await request("/auth/me", { token })).status, 401);
});

test("role middleware rejects disallowed roles and permits allowed roles", async () => {
  const { authorizeRoles } = await import("../src/middleware/authorizeRoles.js");
  const runMiddleware = (middleware, user) =>
    new Promise((resolve) => {
      middleware({ user }, {}, (error) => resolve(error));
    });

  const missingUserError = await runMiddleware(authorizeRoles("ADMIN"), undefined);
  assert.equal(missingUserError.statusCode, 401);
  assert.equal(missingUserError.code, "AUTHENTICATION_REQUIRED");

  const customerError = await runMiddleware(authorizeRoles("ADMIN"), { role: "CUSTOMER" });
  assert.equal(customerError.statusCode, 403);
  assert.equal(customerError.code, "FORBIDDEN");

  assert.equal(await runMiddleware(authorizeRoles("ADMIN"), { role: "ADMIN" }), undefined);
  assert.equal(
    await runMiddleware(authorizeRoles("ADMIN"), { role: "SUPPORT_AGENT" }).then(
      (error) => error?.statusCode,
    ),
    403,
  );
  assert.equal(
    await runMiddleware(authorizeRoles("ADMIN", "SUPPORT_AGENT"), { role: "SUPPORT_AGENT" }),
    undefined,
  );
});

test("invoice uploads are private, deduplicated, auditable, and associable", async () => {
  const admin = await createPrincipal("ADMIN", "phase4-invoice-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase4-invoice-customer@example.test");
  const otherCustomer = await createPrincipal("CUSTOMER", "phase4-invoice-other@example.test");
  const support = await createPrincipal("SUPPORT_AGENT", "phase4-invoice-support@example.test");

  const unauthorized = await requestMultipart("/invoices");
  assert.equal(unauthorized.status, 401);

  const supportUnlinked = await requestMultipart("/invoices", { token: support.token });
  assert.equal(supportUnlinked.status, 403);
  assert.equal(supportUnlinked.data.error.code, "FORBIDDEN");

  const protectedOwner = await requestMultipart("/invoices", {
    token: customer.token,
    fields: { customerId: otherCustomer.user.id },
  });
  assert.equal(protectedOwner.status, 400);
  assert.equal(protectedOwner.data.error.code, "PROTECTED_FIELD");

  const created = await requestMultipart("/invoices", { token: customer.token });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const invoice = created.data.data.invoice;
  assert.equal(invoice.customerId, customer.user.id);
  assert.equal(invoice.orderId, null);
  assert.equal(invoice.validationStatus, "NEEDS_CLARIFICATION");
  assert.deepEqual(invoice.missingFields, ["orderId"]);
  assert.equal(invoice.ocrStatus, "PENDING_NOT_IMPLEMENTED");
  assert.equal("storedFileKey" in invoice, false);
  assert.equal("sourceSha256" in invoice, false);

  const duplicate = await requestMultipart("/invoices", { token: customer.token });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.data.error.code, "INVOICE_DUPLICATE");
  assert.equal(await Invoice.countDocuments({ customerId: customer.user.id }), 1);

  const ownList = await request("/invoices", { token: customer.token });
  assert.equal(ownList.status, 200);
  assert.equal(ownList.data.data.items.length, 1);
  const otherList = await request("/invoices", { token: otherCustomer.token });
  assert.equal(otherList.data.data.items.length, 0);
  assert.equal(
    (await request(`/invoices/${invoice.id}`, { token: otherCustomer.token })).status,
    404,
  );
  assert.equal((await request(`/invoices/${invoice.id}`, { token: support.token })).status, 404);
  assert.equal((await request(`/invoices/${invoice.id}`, { token: admin.token })).status, 200);

  const product = (await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "PHASE4-INVOICE-ORDER", stockQuantity: 2 }),
  })).data.data.product;
  const orderResponse = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      customerId: customer.user.id,
      supportAssigneeId: support.user.id,
      items: [{ productId: product.id, quantity: 1 }],
    },
  });
  assert.equal(orderResponse.status, 201);
  const orderId = orderResponse.data.data.order.id;
  const otherOrder = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      customerId: otherCustomer.user.id,
      items: [{ productId: product.id, quantity: 1 }],
    },
  });
  assert.equal(otherOrder.status, 201);

  const crossCustomerOrder = await requestMultipart("/invoices", {
    token: customer.token,
    fields: { orderId: otherOrder.data.data.order.id },
    bytes: Buffer.concat([onePixelPng, Buffer.from("cross-customer-order")]),
  });
  assert.equal(crossCustomerOrder.status, 404);
  assert.equal(crossCustomerOrder.data.error.code, "ORDER_NOT_FOUND");

  const unassignedSupportOrder = await requestMultipart("/invoices", {
    token: support.token,
    fields: { orderId: otherOrder.data.data.order.id },
    bytes: Buffer.concat([onePixelPng, Buffer.from("unassigned-order")]),
  });
  assert.equal(unassignedSupportOrder.status, 404);
  assert.equal(unassignedSupportOrder.data.error.code, "ORDER_NOT_FOUND");

  const associated = await request(`/invoices/${invoice.id}/order`, {
    method: "PATCH",
    token: customer.token,
    body: { orderId },
  });
  assert.equal(associated.status, 200);
  assert.equal(associated.data.data.invoice.orderId, orderId);
  assert.equal(associated.data.data.invoice.validationStatus, "PENDING");
  assert.deepEqual(associated.data.data.invoice.missingFields, []);
  const repeatedAssociation = await request(`/invoices/${invoice.id}/order`, {
    method: "PATCH",
    token: customer.token,
    body: { orderId },
  });
  assert.equal(repeatedAssociation.status, 200);
  assert.equal(repeatedAssociation.data.data.invoice.orderId, orderId);

  const supportDetail = await request(`/invoices/${invoice.id}`, { token: support.token });
  assert.equal(supportDetail.status, 200);
  const supportAssociation = await request(`/invoices/${invoice.id}/order`, {
    method: "PATCH",
    token: support.token,
    body: { orderId },
  });
  assert.equal(supportAssociation.status, 403);
  assert.equal(supportAssociation.data.error.code, "FORBIDDEN");

  const supportUpload = await requestMultipart("/invoices", {
    token: support.token,
    fields: { orderId },
    bytes: Buffer.concat([onePixelPng, Buffer.from("support-upload")]),
  });
  assert.equal(supportUpload.status, 201);
  assert.equal(supportUpload.data.data.invoice.customerId, customer.user.id);
  assert.equal(supportUpload.data.data.invoice.orderId, orderId);

  const invalidSignature = await requestMultipart("/invoices", {
    token: otherCustomer.token,
    filename: "wrong-signature.pdf",
    mimeType: "application/pdf",
  });
  assert.equal(invalidSignature.status, 400);
  assert.equal(invalidSignature.data.error.code, "FILE_SIGNATURE_MISMATCH");

  const parsedPdf = await requestMultipart("/invoices", {
    token: otherCustomer.token,
    filename: "text-invoice.pdf",
    mimeType: "application/pdf",
    bytes: createMinimalPdf(),
  });
  assert.equal(parsedPdf.status, 201, JSON.stringify(parsedPdf.data));
  assert.equal(parsedPdf.data.data.invoice.parserMetadata.status, "TEXT_EXTRACTED");
  assert.ok(parsedPdf.data.data.invoice.parserMetadata.extractedCharacterCount > 0);

  const invoiceAudits = await AuditLog.find({ entityType: "INVOICE" }).lean();
  assert.ok(invoiceAudits.some((event) => event.action === "INVOICE_UPLOADED"));
  assert.ok(invoiceAudits.some((event) => event.action === "INVOICE_DUPLICATE_UPLOAD"));
  assert.ok(invoiceAudits.some((event) => event.action === "INVOICE_ORDER_ASSOCIATED"));
  assert.ok(invoiceAudits.some((event) => event.action === "INVOICE_UPLOAD_REJECTED"));
  assert.equal((await readdir(testUploadDir)).length, 3);
});

test("invoice upload validation rejects malformed, unsafe, oversized, and missing files", async () => {
  const customer = await createPrincipal("CUSTOMER", "phase4-validation-customer@example.test");
  const beforeFiles = (await readdir(testUploadDir)).sort();
  const checks = [
    [{ token: customer.token, bytes: Buffer.alloc(0) }, "EMPTY_FILE", 400],
    [{ token: customer.token, bytes: Buffer.alloc(2049) }, "FILE_TOO_LARGE", 413],
    [{ token: customer.token, filename: "unsupported.bin", mimeType: "application/octet-stream" }, "UNSUPPORTED_FILE_TYPE", 400],
    [{ token: customer.token, filename: "unsupported-mime.png", mimeType: "application/octet-stream" }, "UNSUPPORTED_FILE_TYPE", 400],
    [{ token: customer.token, filename: "mismatch.png", mimeType: "application/pdf" }, "FILE_TYPE_MISMATCH", 400],
    [{ token: customer.token, bytes: Buffer.from("not an image") }, "FILE_SIGNATURE_MISMATCH", 400],
    [{ token: customer.token, filename: "invalid-utf8.txt", mimeType: "text/plain", bytes: Buffer.from([0xc3, 0x28]) }, "INVALID_FILE_CONTENT", 400],
  ];

  for (const [options, expectedCode, expectedStatus] of checks) {
    const response = await requestMultipart("/invoices", options);
    assert.equal(response.status, expectedStatus, JSON.stringify(response.data));
    assert.equal(response.data.error.code, expectedCode);
  }

  const unsafeFilename = await requestMultipartWithUnsafeFilename(
    "/invoices",
    customer.token,
    "../unsafe.png",
  );
  assert.equal(unsafeFilename.status, 400);
  assert.equal(unsafeFilename.data.error.code, "INVALID_FILENAME");

  const missingFile = await requestMultipart("/invoices", {
    token: customer.token,
    includeFile: false,
  });
  assert.equal(missingFile.status, 400);
  assert.equal(missingFile.data.error.code, "FILE_REQUIRED");
  assert.equal(await Invoice.countDocuments({ customerId: customer.user.id }), 0);
  assert.deepEqual((await readdir(testUploadDir)).sort(), beforeFiles);
});

test("invoice authorization supports ADMIN and customer scopes but restricts support access", async () => {
  const admin = await createPrincipal("ADMIN", "phase4-authz-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase4-authz-customer@example.test");
  const otherCustomer = await createPrincipal("CUSTOMER", "phase4-authz-other@example.test");
  const support = await createPrincipal("SUPPORT_AGENT", "phase4-authz-support@example.test");

  const adminUpload = await requestMultipart("/invoices", {
    token: admin.token,
    fields: { customerId: customer.user.id },
    bytes: Buffer.concat([onePixelPng, Buffer.from("admin-existing-customer")]),
  });
  assert.equal(adminUpload.status, 201);
  assert.equal(adminUpload.data.data.invoice.customerId, customer.user.id);

  const missingCustomerUpload = await requestMultipart("/invoices", {
    token: admin.token,
    fields: { customerId: new mongoose.Types.ObjectId().toString() },
    bytes: Buffer.concat([onePixelPng, Buffer.from("admin-missing-customer")]),
  });
  assert.equal(missingCustomerUpload.status, 404);
  assert.equal(missingCustomerUpload.data.error.code, "CUSTOMER_NOT_FOUND");

  const customerOwnerOverride = await requestMultipart("/invoices", {
    token: customer.token,
    fields: { customerId: otherCustomer.user.id },
    bytes: Buffer.concat([onePixelPng, Buffer.from("customer-owner-override")]),
  });
  assert.equal(customerOwnerOverride.status, 400);
  assert.equal(customerOwnerOverride.data.error.code, "PROTECTED_FIELD");

  const product = (await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "PHASE4-AUTHZ-ORDER", stockQuantity: 3 }),
  })).data.data.product;
  const otherOrder = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      customerId: otherCustomer.user.id,
      items: [{ productId: product.id, quantity: 1 }],
    },
  });
  assert.equal(otherOrder.status, 201);

  const customerCrossOrder = await requestMultipart("/invoices", {
    token: customer.token,
    fields: { orderId: otherOrder.data.data.order.id },
    bytes: Buffer.concat([onePixelPng, Buffer.from("authz-cross-customer-order")]),
  });
  assert.equal(customerCrossOrder.status, 404);
  assert.equal(customerCrossOrder.data.error.code, "ORDER_NOT_FOUND");

  const supportUnassignedOrder = await requestMultipart("/invoices", {
    token: support.token,
    fields: { orderId: otherOrder.data.data.order.id },
    bytes: Buffer.concat([onePixelPng, Buffer.from("authz-support-unassigned")]),
  });
  assert.equal(supportUnassignedOrder.status, 404);
  assert.equal(supportUnassignedOrder.data.error.code, "ORDER_NOT_FOUND");

  const assignedOrder = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      customerId: customer.user.id,
      supportAssigneeId: support.user.id,
      items: [{ productId: product.id, quantity: 1 }],
    },
  });
  assert.equal(assignedOrder.status, 201);
  const documentMarker = "PRIVATE_SUPPORT_INVOICE_DOCUMENT_TEXT";
  const linkedInvoiceBytes = createPdf([documentMarker]);
  const linkedInvoice = await requestMultipart("/invoices", {
    token: admin.token,
    fields: {
      customerId: customer.user.id,
      orderId: assignedOrder.data.data.order.id,
    },
    filename: "authz-linked-invoice.pdf",
    mimeType: "application/pdf",
    bytes: linkedInvoiceBytes,
  });
  assert.equal(linkedInvoice.status, 201);

  const unlinkedInvoice = await requestMultipart("/invoices", {
    token: admin.token,
    fields: { customerId: customer.user.id },
    bytes: Buffer.concat([onePixelPng, Buffer.from("authz-unlinked-invoice")]),
  });
  assert.equal(unlinkedInvoice.status, 201);
  assert.equal(
    (await request(`/invoices/${unlinkedInvoice.data.data.invoice.id}`, { token: support.token })).status,
    404,
  );
  assert.equal(
    (await request(`/invoices/${linkedInvoice.data.data.invoice.id}`, { token: support.token })).status,
    200,
  );
  const supportList = await request("/invoices", { token: support.token });
  assert.equal(supportList.status, 200);
  assert.deepEqual(
    supportList.data.data.items.map((item) => item.id),
    [linkedInvoice.data.data.invoice.id],
  );
  const supportAssociation = await request(
    `/invoices/${linkedInvoice.data.data.invoice.id}/order`,
    {
      method: "PATCH",
      token: support.token,
      body: { orderId: assignedOrder.data.data.order.id },
    },
  );
  assert.equal(supportAssociation.status, 403);
  assert.equal(supportAssociation.data.error.code, "FORBIDDEN");
  const denialEvent = await AuditLog.findOne({
    requestId: supportAssociation.data.requestId,
    action: "INVOICE_ASSOCIATION_DENIED",
  }).lean();
  assert.ok(denialEvent);
  assert.equal(denialEvent.actorId.toString(), support.user.id);
  assert.equal(denialEvent.actorRole, "SUPPORT_AGENT");
  assert.equal(denialEvent.outcome, "FAILURE");
  assert.deepEqual(denialEvent.metadata, { reasonCode: "ROLE_NOT_ALLOWED" });
  assert.equal(denialEvent.beforeSummary, null);
  assert.equal(denialEvent.afterSummary, null);
  const serializedDenial = JSON.stringify(denialEvent);
  assert.equal(serializedDenial.includes(documentMarker), false);
  assert.equal(serializedDenial.includes(linkedInvoiceBytes.toString("base64")), false);
  assert.equal(serializedDenial.includes(support.token), false);

  assert.equal(
    (await request(`/invoices/${linkedInvoice.data.data.invoice.id}`, { token: otherCustomer.token })).status,
    404,
  );
  assert.equal(
    (await request(`/invoices/${linkedInvoice.data.data.invoice.id}`, { token: admin.token })).status,
    200,
  );
});

test("invoice duplicate detection is customer-scoped and storage metadata stays private", async () => {
  const customer = await createPrincipal("CUSTOMER", "phase4-duplicate-customer@example.test");
  const otherCustomer = await createPrincipal("CUSTOMER", "phase4-duplicate-other@example.test");
  const bytes = Buffer.concat([onePixelPng, Buffer.from("same-source-file")]);

  const first = await requestMultipart("/invoices", {
    token: customer.token,
    filename: "customer-original-name.png",
    bytes,
  });
  assert.equal(first.status, 201);
  const firstDto = first.data.data.invoice;
  const storedInvoice = await Invoice.findById(firstDto.id);
  assert.equal(storedInvoice.originalFileName, "customer-original-name.png");
  assert.notEqual(storedInvoice.storedFileKey, storedInvoice.originalFileName);
  assert.match(storedInvoice.storedFileKey, /^[0-9a-f-]{36}\.png$/);
  assert.ok((await readdir(testUploadDir)).includes(storedInvoice.storedFileKey));
  assert.equal("storedFileKey" in firstDto, false);
  assert.equal("sourceSha256" in firstDto, false);

  const sameCustomerDuplicate = await requestMultipart("/invoices", {
    token: customer.token,
    filename: "renamed-copy.png",
    bytes,
  });
  assert.equal(sameCustomerDuplicate.status, 409);
  assert.equal(sameCustomerDuplicate.data.error.code, "INVOICE_DUPLICATE");
  assert.ok(
    sameCustomerDuplicate.data.error.details.some(
      (detail) => detail.field === "priorInvoiceId" && detail.value === firstDto.id,
    ),
  );

  const sameBytesDifferentCustomer = await requestMultipart("/invoices", {
    token: otherCustomer.token,
    filename: "other-customer-copy.png",
    bytes,
  });
  assert.equal(sameBytesDifferentCustomer.status, 201);
  assert.notEqual(sameBytesDifferentCustomer.data.data.invoice.id, firstDto.id);
  assert.equal(JSON.stringify(sameBytesDifferentCustomer.data).includes(firstDto.id), false);
  assert.equal(
    (await Invoice.findById(sameBytesDifferentCustomer.data.data.invoice.id)).sourceSha256,
    storedInvoice.sourceSha256,
  );

  const otherCustomerDuplicate = await requestMultipart("/invoices", {
    token: otherCustomer.token,
    filename: "other-customer-copy-again.png",
    bytes,
  });
  assert.equal(otherCustomerDuplicate.status, 409);
  assert.ok(
    otherCustomerDuplicate.data.error.details.some(
      (detail) => detail.field === "priorInvoiceId" &&
        detail.value === sameBytesDifferentCustomer.data.data.invoice.id,
    ),
  );
  assert.equal(
    JSON.stringify(otherCustomerDuplicate.data).includes(firstDto.id),
    false,
  );
});

test("invoice database persistence failures remove the uploaded file", async () => {
  const customer = await createPrincipal("CUSTOMER", "phase4-persistence-customer@example.test");
  const beforeFiles = (await readdir(testUploadDir)).sort();
  const beforeCount = await Invoice.countDocuments({ customerId: customer.user.id });
  const originalCreate = Invoice.create;
  let response;

  try {
    Invoice.create = async () => {
      throw new Error("controlled invoice persistence failure");
    };
    response = await requestMultipart("/invoices", {
      token: customer.token,
      bytes: Buffer.concat([onePixelPng, Buffer.from("persistence-failure")]),
    });

  } finally {
    Invoice.create = originalCreate;
  }

  assert.equal(response.status, 500);
  assert.equal(await Invoice.countDocuments({ customerId: customer.user.id }), beforeCount);
  assert.deepEqual((await readdir(testUploadDir)).sort(), beforeFiles);
});

test("invoice file cleanup failures return an explicit safe storage error", async () => {
  await assert.rejects(
    removeInvoiceFile(testUploadDir, "cleanup-failure-test"),
    (error) =>
      error.code === "UPLOAD_CLEANUP_FAILED" &&
      error.statusCode === 503 &&
      !error.publicMessage.includes(testUploadDir),
  );
});

test("invoice parser bounds PDF pages and does not fabricate extraction or OCR", async () => {
  const customer = await createPrincipal("CUSTOMER", "phase4-parser-customer@example.test");

  const imageUpload = await requestMultipart("/invoices", {
    token: customer.token,
    bytes: Buffer.concat([onePixelPng, Buffer.from("parser-image")]),
  });
  assert.equal(imageUpload.status, 201);
  assert.equal(imageUpload.data.data.invoice.ocrStatus, "PENDING_NOT_IMPLEMENTED");

  const invalidUtf8 = await requestMultipart("/invoices", {
    token: customer.token,
    filename: "invalid-utf8.txt",
    mimeType: "text/plain",
    bytes: Buffer.from([0xc3, 0x28]),
  });
  assert.equal(invalidUtf8.status, 400);
  assert.equal(invalidUtf8.data.error.code, "INVALID_FILE_CONTENT");

  const malformedPdf = await requestMultipart("/invoices", {
    token: customer.token,
    filename: "malformed.pdf",
    mimeType: "application/pdf",
    bytes: Buffer.from("%PDF-1.4\ninvalid structure"),
  });
  assert.equal(malformedPdf.status, 201);
  const failedParseRecord = await Invoice.findById(malformedPdf.data.data.invoice.id);
  assert.equal(failedParseRecord.documentStatus, "PARSING_FAILED");
  assert.equal(failedParseRecord.parserMetadata.status, "PARSING_FAILED");
  assert.equal(failedParseRecord.parserMetadata.extractedCharacterCount, 0);
  assert.deepEqual(failedParseRecord.extractedData, {});
  assert.equal(failedParseRecord.ocrStatus, "NOT_EVALUATED");

  const imageOnlyPdf = await requestMultipart("/invoices", {
    token: customer.token,
    filename: "image-only.pdf",
    mimeType: "application/pdf",
    bytes: createPdf([""]),
  });
  assert.equal(imageOnlyPdf.status, 201);
  assert.equal(imageOnlyPdf.data.data.invoice.parserMetadata.status, "NO_TEXT");
  assert.equal(imageOnlyPdf.data.data.invoice.ocrStatus, "REQUIRED_NOT_IMPLEMENTED");

  const pageLimitedPdf = await requestMultipart("/invoices", {
    token: customer.token,
    filename: "many-pages.pdf",
    mimeType: "application/pdf",
    bytes: createPdf(["A".repeat(1100), "second-page-content"]),
  });
  assert.equal(pageLimitedPdf.status, 201, JSON.stringify(pageLimitedPdf.data));
  assert.equal(pageLimitedPdf.data.data.invoice.parserMetadata.pageCount, 2);
  assert.equal(pageLimitedPdf.data.data.invoice.parserMetadata.extractedCharacterCount, 1000);
  assert.equal(pageLimitedPdf.data.data.invoice.parserMetadata.textTruncated, true);
});

test("invoice association validates ownership and resolves concurrent attempts consistently", async () => {
  const admin = await createPrincipal("ADMIN", "phase4-association-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase4-association-customer@example.test");
  const otherCustomer = await createPrincipal("CUSTOMER", "phase4-association-other@example.test");
  const product = (await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "PHASE4-ASSOCIATION-ORDER", stockQuantity: 5 }),
  })).data.data.product;

  async function createOrderFor(owner) {
    const result = await request("/orders", {
      method: "POST",
      token: admin.token,
      body: {
        customerId: owner.user.id,
        items: [{ productId: product.id, quantity: 1 }],
      },
    });
    assert.equal(result.status, 201);
    return result.data.data.order.id;
  }

  const customerOrderOne = await createOrderFor(customer);
  const customerOrderTwo = await createOrderFor(customer);
  const otherOrder = await createOrderFor(otherCustomer);
  const uploaded = await requestMultipart("/invoices", {
    token: customer.token,
    bytes: Buffer.concat([onePixelPng, Buffer.from("association-race")]),
  });
  assert.equal(uploaded.status, 201);
  const invoiceId = uploaded.data.data.invoice.id;

  const nonexistentOrder = await request(`/invoices/${invoiceId}/order`, {
    method: "PATCH",
    token: customer.token,
    body: { orderId: new mongoose.Types.ObjectId().toString() },
  });
  assert.equal(nonexistentOrder.status, 404);
  assert.equal(nonexistentOrder.data.error.code, "ORDER_NOT_FOUND");

  const customerOtherOrder = await request(`/invoices/${invoiceId}/order`, {
    method: "PATCH",
    token: customer.token,
    body: { orderId: otherOrder },
  });
  assert.equal(customerOtherOrder.status, 404);
  assert.equal(customerOtherOrder.data.error.code, "ORDER_NOT_FOUND");

  const adminOtherOrder = await request(`/invoices/${invoiceId}/order`, {
    method: "PATCH",
    token: admin.token,
    body: { orderId: otherOrder },
  });
  assert.equal(adminOtherOrder.status, 409);
  assert.equal(adminOtherOrder.data.error.code, "ORDER_CUSTOMER_MISMATCH");

  const concurrentResults = await Promise.all([
    request(`/invoices/${invoiceId}/order`, {
      method: "PATCH",
      token: customer.token,
      body: { orderId: customerOrderOne },
    }),
    request(`/invoices/${invoiceId}/order`, {
      method: "PATCH",
      token: customer.token,
      body: { orderId: customerOrderTwo },
    }),
  ]);
  assert.deepEqual(
    concurrentResults.map((result) => result.status).sort(),
    [200, 409],
  );
  const finalInvoice = await Invoice.findById(invoiceId);
  assert.ok([customerOrderOne, customerOrderTwo].includes(finalInvoice.orderId.toString()));

  const retry = await request(`/invoices/${invoiceId}/order`, {
    method: "PATCH",
    token: customer.token,
    body: { orderId: finalInvoice.orderId.toString() },
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.data.data.invoice.orderId, finalInvoice.orderId.toString());
});

test("invoice audit evidence excludes document contents and authentication data", async () => {
  const admin = await createPrincipal("ADMIN", "phase4-audit-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase4-audit-customer@example.test");
  const marker = "PRIVATE_DOCUMENT_TEXT_SENTINEL_4821";
  const pdfBytes = createPdf([marker]);
  const uploaded = await requestMultipart("/invoices", {
    token: customer.token,
    filename: "audit-private.pdf",
    mimeType: "application/pdf",
    bytes: pdfBytes,
  });
  assert.equal(uploaded.status, 201);

  const product = (await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "PHASE4-AUDIT-ORDER", stockQuantity: 1 }),
  })).data.data.product;
  const order = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      customerId: customer.user.id,
      items: [{ productId: product.id, quantity: 1 }],
    },
  });
  assert.equal(order.status, 201);
  const associated = await request(`/invoices/${uploaded.data.data.invoice.id}/order`, {
    method: "PATCH",
    token: customer.token,
    body: { orderId: order.data.data.order.id },
  });
  assert.equal(associated.status, 200);

  const auditEvents = await AuditLog.find({
    requestId: { $in: [uploaded.data.requestId, associated.data.requestId] },
  }).lean();
  assert.ok(auditEvents.some((event) => event.action === "INVOICE_UPLOADED"));
  assert.ok(auditEvents.some((event) => event.action === "INVOICE_ORDER_ASSOCIATED"));
  const serializedAudit = JSON.stringify(auditEvents);
  assert.equal(serializedAudit.includes(marker), false);
  assert.equal(serializedAudit.includes(pdfBytes.toString("base64")), false);
  assert.equal(serializedAudit.includes(customer.token), false);
  assert.equal(serializedAudit.includes("authorization"), false);
});

test("products enforce roles, validation, search, update, and soft archive", async () => {
  const admin = await createPrincipal("ADMIN", "phase3-products-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase3-products-customer@example.test");
  const support = await createPrincipal("SUPPORT_AGENT", "phase3-products-support@example.test");

  const created = await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput(),
  });
  assert.equal(created.status, 201);
  const product = created.data.data.product;
  assert.equal(product.status, "ACTIVE");
  assert.equal(product.sku, "TEST-LAMP-01");

  for (const token of [customer.token, support.token]) {
    const denied = await request("/products", {
      method: "POST",
      token,
      body: productInput({ sku: "FORBIDDEN-SKU" }),
    });
    assert.equal(denied.status, 403);
  }

  const negativePrice = await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "NEGATIVE-PRICE", priceMinorUnits: -1 }),
  });
  assert.equal(negativePrice.status, 400);

  const negativeStock = await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "NEGATIVE-STOCK", stockQuantity: -1 }),
  });
  assert.equal(negativeStock.status, 400);

  const protectedStatus = await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "PROTECTED-STATUS", status: "ARCHIVED" }),
  });
  assert.equal(protectedStatus.status, 400);

  const duplicateSku = await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput(),
  });
  assert.equal(duplicateSku.status, 409);

  const listed = await request("/products?q=desk%20lamp", { token: customer.token });
  assert.equal(listed.status, 200);
  assert.ok(listed.data.data.items.some((item) => item.id === product.id));

  const updated = await request(`/products/${product.id}`, {
    method: "PUT",
    token: admin.token,
    body: { priceMinorUnits: 1500 },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.data.product.priceMinorUnits, 1500);

  const archived = await request(`/products/${product.id}`, {
    method: "DELETE",
    token: admin.token,
  });
  assert.equal(archived.status, 200);
  assert.equal(archived.data.data.product.status, "ARCHIVED");

  const customerCatalog = await request("/products", { token: customer.token });
  assert.equal(customerCatalog.data.data.items.some((item) => item.id === product.id), false);

  const archivedCatalog = await request("/products?status=ARCHIVED", { token: admin.token });
  assert.ok(archivedCatalog.data.data.items.some((item) => item.id === product.id));

  const productAudits = await AuditLog.find({ entityType: "PRODUCT" }).lean();
  assert.ok(productAudits.some((event) => event.action === "PRODUCT_CREATED"));
  assert.ok(productAudits.some((event) => event.action === "PRODUCT_UPDATED"));
  assert.ok(productAudits.some((event) => event.action === "PRODUCT_ARCHIVED"));
});

test("customer endpoints return explicit safe DTOs and enforce self ownership", async () => {
  const admin = await createPrincipal("ADMIN", "phase3-users-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase3-users-one@example.test");
  const otherCustomer = await createPrincipal("CUSTOMER", "phase3-users-two@example.test");
  const support = await createPrincipal("SUPPORT_AGENT", "phase3-users-support@example.test");

  const list = await request("/users?page=1&limit=100", { token: admin.token });
  assert.equal(list.status, 200);
  assert.ok(list.data.data.items.every((user) => user.role === "CUSTOMER"));
  assert.ok(list.data.data.items.every((user) => !("passwordHash" in user)));
  assert.ok(list.data.data.items.some((user) => user.id === customer.user.id));

  const ownProfile = await request(`/users/${customer.user.id}`, { token: customer.token });
  assert.equal(ownProfile.status, 200);
  assert.equal(ownProfile.data.data.user.id, customer.user.id);
  assert.equal("passwordHash" in ownProfile.data.data.user, false);

  const deniedProfile = await request(`/users/${otherCustomer.user.id}`, { token: customer.token });
  assert.equal(deniedProfile.status, 404);

  const supportList = await request("/users", { token: support.token });
  assert.equal(supportList.status, 403);
  const supportOwnProfile = await request(`/users/${support.user.id}`, { token: support.token });
  assert.equal(supportOwnProfile.status, 200);
  assert.equal(supportOwnProfile.data.data.user.role, "SUPPORT_AGENT");
});

test("orders price from products, protect stock, scope reads, and constrain status changes", async () => {
  const admin = await createPrincipal("ADMIN", "phase3-orders-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase3-orders-one@example.test");
  const otherCustomer = await createPrincipal("CUSTOMER", "phase3-orders-two@example.test");
  const support = await createPrincipal("SUPPORT_AGENT", "phase3-orders-support@example.test");

  const productResponse = await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "ORDER-PRODUCT-1", priceMinorUnits: 250, stockQuantity: 10 }),
  });
  const product = productResponse.data.data.product;
  const secondProductResponse = await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "ORDER-PRODUCT-2", priceMinorUnits: 99, stockQuantity: 1 }),
  });
  const secondProduct = secondProductResponse.data.data.product;
  const firstItem = { productId: product.id, quantity: 2 };

  const forgedTotals = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      customerId: customer.user.id,
      items: [firstItem],
      subtotalMinorUnits: 1,
      totalMinorUnits: 1,
    },
  });
  assert.equal(forgedTotals.status, 400);
  assert.equal((await Product.findById(product.id)).stockQuantity, 10);

  const invalidQuantity = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: { customerId: customer.user.id, items: [{ productId: product.id, quantity: 0 }] },
  });
  assert.equal(invalidQuantity.status, 400);

  const body = {
    customerId: customer.user.id,
    supportAssigneeId: support.user.id,
    idempotencyKey: "phase3-order-one",
    items: [firstItem],
  };
  const created = await request("/orders", { method: "POST", token: admin.token, body });
  assert.equal(created.status, 201);
  const order = created.data.data.order;
  assert.equal(order.subtotalMinorUnits, 500);
  assert.equal(order.taxMinorUnits, 0);
  assert.equal(order.totalMinorUnits, 500);
  assert.equal(order.paidMinorUnits, 0);
  assert.equal(order.items[0].unitPriceMinorUnits, 250);
  assert.equal((await Product.findById(product.id)).stockQuantity, 8);

  await request(`/products/${product.id}`, {
    method: "PUT",
    token: admin.token,
    body: { name: "Renamed lamp", priceMinorUnits: 500 },
  });
  const snapshot = await request(`/orders/${order.id}`, { token: customer.token });
  assert.equal(snapshot.data.data.order.items[0].nameSnapshot, "Test desk lamp");
  assert.equal(snapshot.data.data.order.items[0].unitPriceMinorUnits, 250);

  const reused = await request("/orders", { method: "POST", token: admin.token, body });
  assert.equal(reused.status, 200);
  assert.equal(reused.data.data.reused, true);
  assert.equal(reused.data.data.order.id, order.id);
  assert.equal((await Product.findById(product.id)).stockQuantity, 8);

  const keyConflict = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: { ...body, items: [{ productId: product.id, quantity: 1 }] },
  });
  assert.equal(keyConflict.status, 409);

  const unassignedBody = {
    customerId: customer.user.id,
    idempotencyKey: "phase3-order-unassigned",
    items: [{ productId: product.id.toUpperCase(), quantity: 1 }],
  };
  const unassignedCreated = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: unassignedBody,
  });
  assert.equal(unassignedCreated.status, 201);
  assert.equal(unassignedCreated.data.data.order.supportAssigneeId, null);
  const stockAfterUnassignedCreate = (await Product.findById(product.id)).stockQuantity;

  const unassignedRetry = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: unassignedBody,
  });
  assert.equal(unassignedRetry.status, 200);
  assert.equal(unassignedRetry.data.data.reused, true);
  assert.equal(unassignedRetry.data.data.order.id, unassignedCreated.data.data.order.id);
  assert.equal((await Product.findById(product.id)).stockQuantity, stockAfterUnassignedCreate);

  const normalizedIdRetry = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      ...unassignedBody,
      items: [{ productId: product.id.toLowerCase(), quantity: 1 }],
    },
  });
  assert.equal(normalizedIdRetry.status, 200);
  assert.equal(normalizedIdRetry.data.data.reused, true);
  assert.equal((await Product.findById(product.id)).stockQuantity, stockAfterUnassignedCreate);

  const unassignedKeyConflicts = [
    { ...unassignedBody, items: [{ productId: product.id, quantity: 2 }] },
    { ...unassignedBody, items: [{ productId: secondProduct.id, quantity: 1 }] },
    { ...unassignedBody, supportAssigneeId: support.user.id },
  ];
  for (const conflictBody of unassignedKeyConflicts) {
    const conflict = await request("/orders", {
      method: "POST",
      token: admin.token,
      body: conflictBody,
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.error.code, "IDEMPOTENCY_KEY_REUSED");
  }
  assert.equal((await Product.findById(product.id)).stockQuantity, stockAfterUnassignedCreate);
  assert.equal((await Product.findById(secondProduct.id)).stockQuantity, 1);

  const secondOrder = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: { customerId: otherCustomer.user.id, items: [{ productId: product.id, quantity: 1 }] },
  });
  assert.equal(secondOrder.status, 201);

  const customerOrders = await request("/orders", { token: customer.token });
  assert.equal(customerOrders.data.data.items.length, 2);
  assert.ok(customerOrders.data.data.items.some((item) => item.id === order.id));
  assert.ok(customerOrders.data.data.items.some((item) => item.id === unassignedCreated.data.data.order.id));
  assert.equal((await request(`/orders/${secondOrder.data.data.order.id}`, { token: customer.token })).status, 404);

  const supportOrders = await request("/orders", { token: support.token });
  assert.equal(supportOrders.data.data.items.length, 1);
  assert.equal(supportOrders.data.data.items[0].id, order.id);
  assert.equal((await request(`/orders/${secondOrder.data.data.order.id}`, { token: support.token })).status, 404);

  assert.equal((await request(`/orders/${order.id}/status`, {
    method: "PATCH",
    token: customer.token,
    body: { status: "CONFIRMED" },
  })).status, 403);
  assert.equal((await request(`/orders/${order.id}/status`, {
    method: "PATCH",
    token: support.token,
    body: { status: "CONFIRMED" },
  })).status, 403);

  const confirmed = await request(`/orders/${order.id}/status`, {
    method: "PATCH",
    token: admin.token,
    body: { status: "CONFIRMED" },
  });
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.data.data.order.status, "CONFIRMED");

  const skippedTransition = await request(`/orders/${order.id}/status`, {
    method: "PATCH",
    token: admin.token,
    body: { status: "SHIPPED" },
  });
  assert.equal(skippedTransition.status, 409);

  const unavailableItems = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      customerId: customer.user.id,
      items: [
        { productId: product.id, quantity: 1 },
        { productId: secondProduct.id, quantity: 2 },
      ],
    },
  });
  assert.equal(unavailableItems.status, 409);
  assert.equal((await Product.findById(product.id)).stockQuantity, 6);

  const missingProduct = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: {
      customerId: customer.user.id,
      items: [{ productId: new mongoose.Types.ObjectId().toString(), quantity: 1 }],
    },
  });
  assert.equal(missingProduct.status, 404);

  const cancelOrder = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: { customerId: customer.user.id, items: [{ productId: product.id, quantity: 1 }] },
  });
  assert.equal(cancelOrder.status, 201);
  const cancelled = await request(`/orders/${cancelOrder.data.data.order.id}/status`, {
    method: "PATCH",
    token: admin.token,
    body: { status: "CANCELLED" },
  });
  assert.equal(cancelled.status, 200);
  assert.equal((await Product.findById(product.id)).stockQuantity, 6);

  const confirmedCancelOrder = await request("/orders", {
    method: "POST",
    token: admin.token,
    body: { customerId: customer.user.id, items: [{ productId: product.id, quantity: 2 }] },
  });
  assert.equal(confirmedCancelOrder.status, 201);
  assert.equal((await request(`/orders/${confirmedCancelOrder.data.data.order.id}/status`, {
    method: "PATCH",
    token: admin.token,
    body: { status: "CONFIRMED" },
  })).status, 200);
  assert.equal((await request(`/orders/${confirmedCancelOrder.data.data.order.id}/status`, {
    method: "PATCH",
    token: admin.token,
    body: { status: "CANCELLED" },
  })).status, 200);
  assert.equal((await Product.findById(product.id)).stockQuantity, 6);

  const orderAudits = await AuditLog.find({ entityType: "ORDER" }).lean();
  assert.ok(orderAudits.some((event) => event.action === "ORDER_CREATED"));
  assert.ok(orderAudits.some((event) => event.action === "ORDER_STATUS_UPDATED"));
});

test("standalone cancellation reports unconfirmed compensation writes", async (t) => {
  if (await supportsMongoTransactions()) {
    t.skip("Standalone compensation recovery is not used when MongoDB transactions are available.");
    return;
  }

  const admin = await createPrincipal("ADMIN", "phase3-cancel-compensation-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase3-cancel-compensation-customer@example.test");

  async function createCancelableOrder(suffix) {
    const firstProduct = (await request("/products", {
      method: "POST",
      token: admin.token,
      body: productInput({ sku: `CANCEL-${suffix}-1`, stockQuantity: 3 }),
    })).data.data.product;
    const secondProduct = (await request("/products", {
      method: "POST",
      token: admin.token,
      body: productInput({ sku: `CANCEL-${suffix}-2`, stockQuantity: 3 }),
    })).data.data.product;
    const created = await request("/orders", {
      method: "POST",
      token: admin.token,
      body: {
        customerId: customer.user.id,
        items: [
          { productId: firstProduct.id, quantity: 1 },
          { productId: secondProduct.id, quantity: 1 },
        ],
      },
    });
    assert.equal(created.status, 201);
    return { orderId: created.data.data.order.id, firstProduct, secondProduct };
  }

  const originalProductUpdateOne = Product.updateOne;
  const originalOrderUpdateOne = Order.updateOne;

  try {
    const inventoryRollbackCase = await createCancelableOrder("INVENTORY");
    let restorationCount = 0;
    Product.updateOne = function updateProductForInventoryFailure(filter, update, options) {
      const increment = update?.$inc?.stockQuantity;
      if (increment > 0 && ++restorationCount === 2) {
        return Promise.resolve({ matchedCount: 0, modifiedCount: 0 });
      }
      if (increment < 0) {
        return Promise.resolve({ matchedCount: 0, modifiedCount: 0 });
      }
      return originalProductUpdateOne.call(this, filter, update, options);
    };

    const inventoryRollback = await request(`/orders/${inventoryRollbackCase.orderId}/status`, {
      method: "PATCH",
      token: admin.token,
      body: { status: "CANCELLED" },
    });
    assert.equal(inventoryRollback.status, 503);
    assert.equal(inventoryRollback.data.error.code, "INVENTORY_COMPENSATION_FAILED");
    assert.equal((await Order.findById(inventoryRollbackCase.orderId)).status, "PENDING");

    Product.updateOne = originalProductUpdateOne;
    const orderRollbackCase = await createCancelableOrder("ORDER");
    restorationCount = 0;
    Product.updateOne = function updateProductForOrderFailure(filter, update, options) {
      const increment = update?.$inc?.stockQuantity;
      if (increment > 0 && ++restorationCount === 2) {
        return Promise.resolve({ matchedCount: 0, modifiedCount: 0 });
      }
      return originalProductUpdateOne.call(this, filter, update, options);
    };
    Order.updateOne = function failStatusReversion(filter, update, options) {
      if (filter.status === "CANCELLED" && update?.$set?.status === "PENDING") {
        return Promise.resolve({ matchedCount: 0, modifiedCount: 0 });
      }
      return originalOrderUpdateOne.call(this, filter, update, options);
    };

    const orderRollback = await request(`/orders/${orderRollbackCase.orderId}/status`, {
      method: "PATCH",
      token: admin.token,
      body: { status: "CANCELLED" },
    });
    assert.equal(orderRollback.status, 503);
    assert.equal(orderRollback.data.error.code, "INVENTORY_COMPENSATION_FAILED");
    assert.equal((await Order.findById(orderRollbackCase.orderId)).status, "CANCELLED");
  } finally {
    Product.updateOne = originalProductUpdateOne;
    Order.updateOne = originalOrderUpdateOne;
  }
});

test("complaints enforce customer ownership, assignment scope, and safe updates", async () => {
  const admin = await createPrincipal("ADMIN", "phase3-complaints-admin@example.test");
  const customer = await createPrincipal("CUSTOMER", "phase3-complaints-one@example.test");
  const otherCustomer = await createPrincipal("CUSTOMER", "phase3-complaints-two@example.test");
  const support = await createPrincipal("SUPPORT_AGENT", "phase3-complaints-support@example.test");

  const product = (await request("/products", {
    method: "POST",
    token: admin.token,
    body: productInput({ sku: "COMPLAINT-ORDER-PRODUCT" }),
  })).data.data.product;
  const customerOrder = (await request("/orders", {
    method: "POST",
    token: admin.token,
    body: { customerId: customer.user.id, items: [{ productId: product.id, quantity: 1 }] },
  })).data.data.order;
  const otherOrder = (await request("/orders", {
    method: "POST",
    token: admin.token,
    body: { customerId: otherCustomer.user.id, items: [{ productId: product.id, quantity: 1 }] },
  })).data.data.order;

  const baseComplaint = {
    title: "Damaged product",
    description: "The delivered product arrived damaged and needs review.",
    category: "PRODUCT_QUALITY",
    severity: "MEDIUM",
  };

  const forgedOwner = await request("/complaints", {
    method: "POST",
    token: customer.token,
    body: { ...baseComplaint, customerId: otherCustomer.user.id },
  });
  assert.equal(forgedOwner.status, 400);

  const forgedAiFields = await request("/complaints", {
    method: "POST",
    token: customer.token,
    body: { ...baseComplaint, aiWorkflowIds: [new mongoose.Types.ObjectId().toString()] },
  });
  assert.equal(forgedAiFields.status, 400);

  const ownComplaint = await request("/complaints", {
    method: "POST",
    token: customer.token,
    body: { ...baseComplaint, orderId: customerOrder.id },
  });
  assert.equal(ownComplaint.status, 201);
  assert.equal(ownComplaint.data.data.complaint.customerId, customer.user.id);
  assert.equal(ownComplaint.data.data.complaint.orderId, customerOrder.id);
  assert.equal(ownComplaint.data.data.complaint.status, "OPEN");
  assert.equal("aiWorkflowIds" in ownComplaint.data.data.complaint, false);

  const unauthorizedOrder = await request("/complaints", {
    method: "POST",
    token: customer.token,
    body: { ...baseComplaint, orderId: otherOrder.id },
  });
  assert.equal(unauthorizedOrder.status, 404);
  assert.equal(unauthorizedOrder.data.error.code, "ORDER_NOT_FOUND");

  const supportComplaint = await request("/complaints", {
    method: "POST",
    token: support.token,
    body: { ...baseComplaint, customerId: customer.user.id, orderId: customerOrder.id },
  });
  assert.equal(supportComplaint.status, 201);
  assert.equal(supportComplaint.data.data.complaint.assigneeId, support.user.id);

  const adminAssignedComplaint = await request("/complaints", {
    method: "POST",
    token: admin.token,
    body: {
      ...baseComplaint,
      customerId: otherCustomer.user.id,
      assigneeId: support.user.id,
    },
  });
  assert.equal(adminAssignedComplaint.status, 201);

  const adminUnassignedComplaint = await request("/complaints", {
    method: "POST",
    token: admin.token,
    body: { ...baseComplaint, customerId: otherCustomer.user.id },
  });
  assert.equal(adminUnassignedComplaint.status, 201);

  const customerComplaints = await request("/complaints", { token: customer.token });
  assert.equal(customerComplaints.data.data.items.length, 2);
  assert.equal((await request(`/complaints/${adminAssignedComplaint.data.data.complaint.id}`, { token: customer.token })).status, 404);

  const supportComplaints = await request("/complaints", { token: support.token });
  assert.equal(supportComplaints.data.data.items.length, 2);
  assert.equal((await request(`/complaints/${adminUnassignedComplaint.data.data.complaint.id}`, { token: support.token })).status, 404);
  assert.equal((await request("/complaints", { token: admin.token })).data.data.items.length, 4);

  assert.equal((await request(`/complaints/${ownComplaint.data.data.complaint.id}/status`, {
    method: "PATCH",
    token: customer.token,
    body: { status: "IN_PROGRESS" },
  })).status, 403);

  const supportUpdate = await request(`/complaints/${supportComplaint.data.data.complaint.id}/status`, {
    method: "PATCH",
    token: support.token,
    body: { status: "IN_PROGRESS", resolutionSummary: "Agent is reviewing the issue." },
  });
  assert.equal(supportUpdate.status, 200);
  assert.equal(supportUpdate.data.data.complaint.status, "IN_PROGRESS");

  const supportAssignmentAttempt = await request(`/complaints/${supportComplaint.data.data.complaint.id}/status`, {
    method: "PATCH",
    token: support.token,
    body: { status: "RESOLVED", assigneeId: support.user.id },
  });
  assert.equal(supportAssignmentAttempt.status, 403);

  const invalidTransition = await request(`/complaints/${adminAssignedComplaint.data.data.complaint.id}/status`, {
    method: "PATCH",
    token: admin.token,
    body: { status: "CLOSED" },
  });
  assert.equal(invalidTransition.status, 409);

  const assignedByAdmin = await request(`/complaints/${adminUnassignedComplaint.data.data.complaint.id}/status`, {
    method: "PATCH",
    token: admin.token,
    body: { status: "OPEN", assigneeId: support.user.id },
  });
  assert.equal(assignedByAdmin.status, 200);
  assert.equal(assignedByAdmin.data.data.complaint.assigneeId, support.user.id);

  const adminDashboard = await request("/dashboard", { token: admin.token });
  assert.equal(adminDashboard.status, 200);
  assert.equal(adminDashboard.data.data.totalCustomers, await User.countDocuments({ role: "CUSTOMER" }));
  assert.equal(adminDashboard.data.data.totalOrders, await Order.countDocuments({}));
  assert.equal(adminDashboard.data.data.totalComplaints, await Complaint.countDocuments({}));
  assert.ok(adminDashboard.data.data.recentActivity.length > 0);
  assert.equal("refunds" in adminDashboard.data.data, false);
  assert.equal("aiUsage" in adminDashboard.data.data, false);

  const customerDashboard = await request("/dashboard/me", { token: customer.token });
  assert.equal(customerDashboard.status, 200);
  assert.equal(customerDashboard.data.data.totalOrders, await Order.countDocuments({ customerId: customer.user.id }));
  assert.equal(customerDashboard.data.data.totalComplaints, await Complaint.countDocuments({ customerId: customer.user.id }));
  assert.equal("totalCustomers" in customerDashboard.data.data, false);

  const supportDashboard = await request("/dashboard/me", { token: support.token });
  assert.equal(supportDashboard.status, 200);
  assert.equal(supportDashboard.data.data.totalComplaints, await Complaint.countDocuments({ assigneeId: support.user.id }));
  assert.equal("totalCustomers" in supportDashboard.data.data, false);
  assert.equal((await request("/dashboard", { token: customer.token })).status, 403);

  const recentAudit = await AuditLog.find({}).lean();
  const serializedAudit = JSON.stringify(recentAudit);
  assert.equal(serializedAudit.includes("Phase3-test-password-123"), false);
  assert.equal(serializedAudit.includes("passwordHash"), false);
  const auditId = recentAudit[0]._id.toString();
  await assert.rejects(AuditLog.updateOne({ _id: auditId }, { $set: { outcome: "FAILURE" } }));
  assert.equal((await request(`/audit/${auditId}`, { method: "PATCH", token: admin.token, body: { outcome: "FAILURE" } })).status, 404);
});
