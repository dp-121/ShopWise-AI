function createRateLimitResponse(request, response, status, code, message, retryAfterSeconds) {
  if (retryAfterSeconds) {
    response.set("Retry-After", String(retryAfterSeconds));
  }

  response.status(status).json({
    success: false,
    error: { code, message, details: [] },
    requestId: request.requestId,
  });
}

export function createRateLimiter({
  windowMs,
  maxRequests,
  maxClients = 10_000,
  now = Date.now,
  keyGenerator = (request) => request.ip,
}) {
  if (
    !Number.isSafeInteger(windowMs) ||
    windowMs < 1 ||
    !Number.isSafeInteger(maxRequests) ||
    maxRequests < 1 ||
    !Number.isSafeInteger(maxClients) ||
    maxClients < 1
  ) {
    throw new TypeError("Rate-limit settings must be positive safe integers.");
  }

  const clients = new Map();
  let requestsSinceCleanup = 0;

  function removeExpiredClients(currentTime) {
    for (const [key, entry] of clients) {
      if (entry.resetAt <= currentTime) {
        clients.delete(key);
      }
    }
  }

  return function rateLimit(request, response, next) {
    const currentTime = now();
    requestsSinceCleanup += 1;
    if (requestsSinceCleanup >= 256) {
      removeExpiredClients(currentTime);
      requestsSinceCleanup = 0;
    }

    const candidateKey = keyGenerator(request);
    const key =
      typeof candidateKey === "string" && candidateKey.length > 0
        ? candidateKey
        : "unknown";
    let entry = clients.get(key);

    if (entry && entry.resetAt <= currentTime) {
      clients.delete(key);
      entry = undefined;
    }

    if (!entry) {
      if (clients.size >= maxClients) {
        createRateLimitResponse(
          request,
          response,
          503,
          "RATE_LIMIT_CAPACITY",
          "The service is temporarily unable to accept additional requests.",
          60,
        );
        return;
      }

      entry = { count: 0, resetAt: currentTime + windowMs };
      clients.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, maxRequests - entry.count);
    response.set("RateLimit-Limit", String(maxRequests));
    response.set("RateLimit-Remaining", String(remaining));
    response.set("RateLimit-Reset", String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > maxRequests) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((entry.resetAt - currentTime) / 1000),
      );
      createRateLimitResponse(
        request,
        response,
        429,
        "RATE_LIMITED",
        "Too many requests. Please retry later.",
        retryAfterSeconds,
      );
      return;
    }

    next();
  };
}

const fifteenMinutesMs = 15 * 60 * 1000;

export const authRateLimit = createRateLimiter({
  windowMs: fifteenMinutesMs,
  maxRequests: 10,
});

export const aiExecutionRateLimit = createRateLimiter({
  windowMs: fifteenMinutesMs,
  maxRequests: 100,
});

export const invoiceUploadRateLimit = createRateLimiter({
  windowMs: fifteenMinutesMs,
  maxRequests: 60,
});
