export class AIProviderError extends Error {
  constructor(
    category,
    {
      httpStatus = null,
      retryable = false,
      retryAfterMs = null,
      providerUnavailable = false,
    } = {},
  ) {
    super(category);
    this.name = "AIProviderError";
    this.category = category;
    this.httpStatus = httpStatus;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
    this.providerUnavailable = providerUnavailable;
  }
}

const MAX_PROVIDER_RESPONSE_BYTES = 1_048_576;

function parseRetryAfter(value) {
  if (!value) {
    return null;
  }

  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds * 1000);
  }

  const dateMilliseconds = Date.parse(value);
  return Number.isNaN(dateMilliseconds)
    ? null
    : Math.max(0, dateMilliseconds - Date.now());
}

function providerErrorForStatus(status, retryAfterMs) {
  if (status === 408) {
    return new AIProviderError("PROVIDER_TIMEOUT", {
      httpStatus: status,
      retryable: true,
    });
  }

  if (status === 401 || status === 403) {
    return new AIProviderError("PROVIDER_AUTHENTICATION_FAILED", {
      httpStatus: status,
      providerUnavailable: true,
    });
  }

  if (status === 429) {
    return new AIProviderError("PROVIDER_RATE_LIMITED", {
      httpStatus: status,
      retryable: true,
      retryAfterMs,
    });
  }

  if (status >= 500) {
    return new AIProviderError("PROVIDER_SERVER_ERROR", {
      httpStatus: status,
      retryable: true,
    });
  }

  if (status === 404) {
    return new AIProviderError("PROVIDER_MODEL_UNAVAILABLE", {
      httpStatus: status,
    });
  }

  return new AIProviderError("PROVIDER_REQUEST_REJECTED", {
    httpStatus: status,
  });
}

async function readJsonResponse(response) {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new AIProviderError("PROVIDER_RESPONSE_INVALID", {
      httpStatus: response.status,
    });
  }

  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      totalBytes += value.byteLength;
      if (totalBytes > MAX_PROVIDER_RESPONSE_BYTES) {
        await reader.cancel().catch(() => {});
        throw new AIProviderError("PROVIDER_RESPONSE_TOO_LARGE", {
          httpStatus: response.status,
        });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AIProviderError("PROVIDER_RESPONSE_INVALID", {
      httpStatus: response.status,
    });
  }
}

async function requestJson(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      ...options,
      signal: controller.signal,
    });
    const length = Number(response.headers.get("content-length"));

    if (Number.isFinite(length) && length > MAX_PROVIDER_RESPONSE_BYTES) {
      throw new AIProviderError("PROVIDER_RESPONSE_TOO_LARGE", {
        httpStatus: response.status,
      });
    }

    if (!response.ok) {
      throw providerErrorForStatus(
        response.status,
        parseRetryAfter(response.headers.get("retry-after")),
      );
    }

    return await readJsonResponse(response);
  } catch (error) {
    if (error instanceof AIProviderError) {
      throw error;
    }

    if (controller.signal.aborted) {
      throw new AIProviderError("PROVIDER_TIMEOUT", { retryable: true });
    }

    throw new AIProviderError("PROVIDER_NETWORK_ERROR", { retryable: true });
  } finally {
    clearTimeout(timeout);
  }
}

function validTokenCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function normalizeUsage(inputTokens, outputTokens, totalTokens) {
  const input = validTokenCount(inputTokens);
  const output = validTokenCount(outputTokens);
  const total = validTokenCount(totalTokens);
  const derivedTotal = total === null && input !== null && output !== null;

  return {
    inputTokens: input,
    outputTokens: output,
    totalTokens: total ?? (derivedTotal ? input + output : null),
    usageSource:
      input !== null || output !== null || total !== null
        ? total === null && derivedTotal
          ? "DERIVED_FROM_PROVIDER_COUNTS"
          : "PROVIDER_REPORTED"
        : "UNAVAILABLE",
  };
}

function normalizeGemini(payload) {
  const candidate = payload?.candidates?.[0];
  const text = candidate?.content?.parts
    ?.map((part) => (typeof part?.text === "string" ? part.text : ""))
    .join("");

  if (typeof text !== "string" || !candidate) {
    throw new AIProviderError("PROVIDER_RESPONSE_INVALID");
  }

  const usage = payload.usageMetadata || {};
  return {
    text,
    finishReason: candidate.finishReason || null,
    responseId: typeof payload.responseId === "string" ? payload.responseId : null,
    ...normalizeUsage(
      usage.promptTokenCount,
      usage.candidatesTokenCount,
      usage.totalTokenCount,
    ),
  };
}

function normalizeOpenAICompatible(payload) {
  const choice = payload?.choices?.[0];
  const content = choice?.message?.content;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map((part) => (typeof part?.text === "string" ? part.text : ""))
            .join("")
        : null;

  if (typeof text !== "string" || !choice) {
    throw new AIProviderError("PROVIDER_RESPONSE_INVALID");
  }

  const usage = payload.usage || {};
  return {
    text,
    finishReason: choice.finish_reason || null,
    responseId: typeof payload.id === "string" ? payload.id : null,
    ...normalizeUsage(
      usage.prompt_tokens,
      usage.completion_tokens,
      usage.total_tokens,
    ),
  };
}

function assertCredential(apiKey) {
  if (!apiKey) {
    throw new AIProviderError("PROVIDER_CREDENTIAL_MISSING", {
      providerUnavailable: true,
    });
  }
}

export function createProviderRegistry({
  apiKeys = {},
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const unavailableProviders = new Set();
  const adapters = {
    gemini: async (apiKey, prompt, route) => {
      assertCredential(apiKey);
      const model = encodeURIComponent(route.modelIdentifier);
      const payload = await requestJson(
        fetchImpl,
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: prompt.systemText }],
            },
            contents: [
              {
                role: "user",
                parts: [{ text: prompt.userText }],
              },
            ],
            generationConfig: {
              temperature: route.temperature,
              maxOutputTokens: route.maxOutputTokens,
              responseMimeType: "application/json",
            },
          }),
        },
        route.timeoutMs,
      );
      return normalizeGemini(payload);
    },
    groq: async (apiKey, prompt, route) => {
      assertCredential(apiKey);
      const payload = await requestJson(
        fetchImpl,
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: route.modelIdentifier,
            messages: [
              { role: "system", content: prompt.systemText },
              { role: "user", content: prompt.userText },
            ],
            temperature: route.temperature,
            max_tokens: route.maxOutputTokens,
            response_format: { type: "json_object" },
          }),
        },
        route.timeoutMs,
      );
      return normalizeOpenAICompatible(payload);
    },
    openrouter: async (apiKey, prompt, route) => {
      assertCredential(apiKey);
      const payload = await requestJson(
        fetchImpl,
        "https://openrouter.ai/api/v1/chat/completions",
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: route.modelIdentifier,
            messages: [
              { role: "system", content: prompt.systemText },
              { role: "user", content: prompt.userText },
            ],
            temperature: route.temperature,
            max_tokens: route.maxOutputTokens,
            response_format: { type: "json_object" },
          }),
        },
        route.timeoutMs,
      );
      return normalizeOpenAICompatible(payload);
    },
  };

  return {
    hasCredentials(provider) {
      return Boolean(apiKeys[provider]);
    },
    isUnavailable(provider) {
      return unavailableProviders.has(provider);
    },
    markUnavailable(provider) {
      unavailableProviders.add(provider);
    },
    async generate(provider, prompt, route) {
      if (!Object.hasOwn(adapters, provider)) {
        throw new AIProviderError("PROVIDER_NOT_SUPPORTED");
      }

      if (unavailableProviders.has(provider)) {
        throw new AIProviderError("PROVIDER_UNAVAILABLE", {
          providerUnavailable: true,
        });
      }

      return adapters[provider](apiKeys[provider], prompt, route);
    },
  };
}
