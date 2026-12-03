import assert from "node:assert/strict";
import { test } from "node:test";
import { createRateLimiter } from "../src/middleware/rateLimit.js";

function createResponse() {
  return {
    headers: {},
    statusCode: null,
    body: null,
    set(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("rate limiter blocks excess requests and permits the client after the window", () => {
  let currentTime = 1_000;
  const limiter = createRateLimiter({
    windowMs: 1_000,
    maxRequests: 2,
    now: () => currentTime,
  });
  let nextCalls = 0;
  const request = { ip: "192.0.2.1", requestId: "test-request" };

  for (let index = 0; index < 2; index += 1) {
    limiter(request, createResponse(), () => {
      nextCalls += 1;
    });
  }

  const limitedResponse = createResponse();
  limiter(request, limitedResponse, () => {
    nextCalls += 1;
  });

  assert.equal(nextCalls, 2);
  assert.equal(limitedResponse.statusCode, 429);
  assert.equal(limitedResponse.body.error.code, "RATE_LIMITED");
  assert.equal(limitedResponse.body.requestId, "test-request");
  assert.equal(limitedResponse.headers["Retry-After"], "1");

  currentTime = 2_000;
  const allowedResponse = createResponse();
  limiter(request, allowedResponse, () => {
    nextCalls += 1;
  });

  assert.equal(nextCalls, 3);
  assert.equal(allowedResponse.headers["RateLimit-Remaining"], "1");
});

test("rate limiter bounds retained client keys and rejects new keys at capacity", () => {
  const limiter = createRateLimiter({
    windowMs: 10_000,
    maxRequests: 5,
    maxClients: 1,
    now: () => 1_000,
  });
  const fullResponse = createResponse();

  limiter({ ip: "192.0.2.1" }, createResponse(), () => {});
  limiter({ ip: "192.0.2.2" }, fullResponse, () => {
    assert.fail("A new client must not bypass the configured capacity.");
  });

  assert.equal(fullResponse.statusCode, 503);
  assert.equal(fullResponse.body.error.code, "RATE_LIMIT_CAPACITY");
  assert.equal(fullResponse.headers["Retry-After"], "60");
});

test("rate limiter rejects invalid policy configuration", () => {
  assert.throws(
    () => createRateLimiter({ windowMs: 0, maxRequests: 1 }),
    /positive safe integers/,
  );
});
