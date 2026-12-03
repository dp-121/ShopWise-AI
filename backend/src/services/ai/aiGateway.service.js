import { randomUUID } from "node:crypto";
import AIWorkflow from "../../models/AIWorkflow.js";
import UsageLog from "../../models/UsageLog.js";
import { env } from "../../config/env.js";
import { appendAuditEvent } from "../audit.service.js";
import { httpError } from "../../utils/httpError.js";
import { createProviderRegistry, AIProviderError } from "./providers.js";
import {
  getBudgetSnapshot,
  markReservationCalling,
  reconcileProviderAttempt,
  reserveProviderAttempt,
} from "./budget.service.js";
import { resolveTaskRoute } from "./routeConfig.service.js";
import {
  gatewaySmokeTestOutputSchema,
  validateStructuredOutput,
} from "./structuredOutput.service.js";
import {
  buildGatewaySmokeTestPrompt,
  gatewaySmokeTestPromptVersion,
} from "../../prompts/gatewaySmokeTest.prompt.js";

const defaultSleep = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

function providerEnum(provider) {
  return provider.toUpperCase();
}

function asSafePublicError(error) {
  if (error?.statusCode && error?.code) {
    return error;
  }

  if (error instanceof AIProviderError) {
    return httpError(
      503,
      error.category,
      "The configured AI provider could not complete the request.",
    );
  }

  return httpError(
    503,
    "AI_WORKFLOW_FAILED",
    "The AI workflow could not be completed.",
  );
}

function costFromProviderUsage(route, response) {
  if (
    response.inputTokens === null ||
    response.outputTokens === null ||
    !Number.isSafeInteger(response.inputTokens) ||
    !Number.isSafeInteger(response.outputTokens)
  ) {
    return null;
  }

  const { inputMinorUnitsPerMillionTokens, outputMinorUnitsPerMillionTokens } =
    route.pricing;
  const numerator =
    BigInt(response.inputTokens) * BigInt(inputMinorUnitsPerMillionTokens) +
    BigInt(response.outputTokens) * BigInt(outputMinorUnitsPerMillionTokens);
  const million = 1_000_000n;
  const cost = (numerator + million - 1n) / million;

  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw httpError(
      503,
      "AI_USAGE_ACCOUNTING_FAILED",
      "Provider usage exceeded the supported accounting range.",
    );
  }

  return Number(cost);
}

function providerAttemptRequest(request, providerAttemptId) {
  return {
    requestId: `${request.requestId}:ai:${providerAttemptId}`,
    user: request.user || null,
    ip: request.ip || "",
    get: (name) => request.get?.(name) || "",
  };
}

async function writeUsageLog(attempt) {
  try {
    const [created] = await UsageLog.create([attempt]);
    return created;
  } catch (error) {
    if (error?.code === 11000) {
      return UsageLog.findOne({ providerAttemptId: attempt.providerAttemptId });
    }

    throw error;
  }
}

function safeOutputSummary(data) {
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.keys(data).some((key) => /token|secret|password|prompt|document|raw/i.test(key))
  ) {
    throw httpError(
      503,
      "AI_OUTPUT_REDACTION_FAILED",
      "The validated provider response could not be safely summarized.",
    );
  }

  return data;
}

function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }

  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function auditContext(request) {
  return {
    requestId: request.requestId || randomUUID(),
    user: request.user || null,
    ip: request.ip || "",
    get: (name) => request.get?.(name) || "",
  };
}

async function auditWorkflow(request, workflow, action, outcome, metadata = {}) {
  await appendAuditEvent({
    request: auditContext(request),
    action,
    entityType: "AI_WORKFLOW",
    entityId: workflow._id,
    outcome,
    metadata,
  });
}

async function auditProviderAttempt(
  request,
  workflow,
  attemptId,
  route,
  routeRole,
  attemptNumber,
  outcome,
  errorCategory,
) {
  await appendAuditEvent({
    request: providerAttemptRequest(request, attemptId),
    action: "AI_PROVIDER_ATTEMPT",
    entityType: "AI_WORKFLOW",
    entityId: workflow._id,
    outcome,
    metadata: {
      provider: providerEnum(route.provider),
      modelIdentifier: route.modelIdentifier,
      providerAttemptId: attemptId,
      routeRole,
      attemptNumber,
      errorCategory,
    },
  });
}

async function recordNoCallAttempt({
  workflow,
  request,
  taskType,
  route,
  routeRole,
  attemptNumber,
  category,
}) {
  const providerAttemptId = randomUUID();
  await writeUsageLog({
    workflowId: workflow._id,
    requestId: request.requestId,
    providerAttemptId,
    taskType,
    provider: providerEnum(route.provider),
    modelIdentifier: route.modelIdentifier,
    routeRole,
    attemptNumber,
    outcome: "FAILED",
    usageSource: "UNAVAILABLE",
    estimatedCostMinorUnits: 0,
    costMinorUnits: 0,
    costSource: "UNAVAILABLE",
    currency: env.aiBudgetCurrency,
    errorCategory: category,
  });
  await auditProviderAttempt(
    request,
    workflow,
    providerAttemptId,
    route,
    routeRole,
    attemptNumber,
    "FAILURE",
    category,
  );
}

async function recordBlockedAttempt({
  workflow,
  request,
  taskType,
  route,
  routeRole,
  attemptNumber,
  reservation,
}) {
  await writeUsageLog({
    workflowId: workflow._id,
    requestId: request.requestId,
    providerAttemptId: reservation.providerAttemptId,
    taskType,
    provider: providerEnum(route.provider),
    modelIdentifier: route.modelIdentifier,
    routeRole,
    attemptNumber,
    outcome: "BLOCKED",
    usageSource: "UNAVAILABLE",
    estimatedCostMinorUnits: reservation.estimatedCostMinorUnits,
    costMinorUnits: null,
    costSource: "UNAVAILABLE",
    currency: reservation.currency,
    errorCategory: "AI_BUDGET_EXCEEDED",
  });
  await auditProviderAttempt(
    request,
    workflow,
    reservation.providerAttemptId,
    route,
    routeRole,
    attemptNumber,
    "FAILURE",
    "AI_BUDGET_EXCEEDED",
  );
  await appendAuditEvent({
    request: providerAttemptRequest(request, reservation.providerAttemptId),
    action: "AI_BUDGET_BLOCKED",
    entityType: "AI_WORKFLOW",
    entityId: workflow._id,
    outcome: "FAILURE",
    metadata: {
      provider: providerEnum(route.provider),
      modelIdentifier: route.modelIdentifier,
      providerAttemptId: reservation.providerAttemptId,
      routeRole,
      attemptNumber,
      estimatedCostMinorUnits: reservation.estimatedCostMinorUnits,
    },
  });
}

async function recordProviderResponse({
  workflow,
  request,
  taskType,
  route,
  routeRole,
  attemptNumber,
  reservation,
  response,
  validationError,
}) {
  const actualCostMinorUnits = costFromProviderUsage(route, response);
  const chargedCost =
    actualCostMinorUnits ?? reservation.estimatedCostMinorUnits;
  const hasProviderUsage = actualCostMinorUnits !== null;

  await writeUsageLog({
    workflowId: workflow._id,
    requestId: request.requestId,
    providerAttemptId: reservation.providerAttemptId,
    taskType,
    provider: providerEnum(route.provider),
    modelIdentifier: route.modelIdentifier,
    routeRole,
    attemptNumber,
    outcome: "SUCCESS",
    inputTokens: response.inputTokens,
    outputTokens: response.outputTokens,
    totalTokens: response.totalTokens,
    usageSource: response.usageSource,
    estimatedCostMinorUnits: reservation.estimatedCostMinorUnits,
    costMinorUnits: chargedCost,
    costSource: hasProviderUsage ? "PROVIDER_USAGE" : "BOUNDED_ESTIMATE",
    currency: reservation.currency,
    errorCategory: validationError,
  });

  await auditProviderAttempt(
    request,
    workflow,
    reservation.providerAttemptId,
    route,
    routeRole,
    attemptNumber,
    "SUCCESS",
    validationError,
  );
  await reconcileProviderAttempt({
    reservationId: reservation.reservationId,
    actualCostMinorUnits: chargedCost,
    targetStatus: "COMMITTED",
  });
}

async function recordProviderFailure({
  workflow,
  request,
  taskType,
  route,
  routeRole,
  attemptNumber,
  reservation,
  error,
}) {
  const chargeMayHaveOccurred =
    error.category !== "PROVIDER_CREDENTIAL_MISSING" &&
    error.category !== "PROVIDER_AUTHENTICATION_FAILED" &&
    error.category !== "PROVIDER_MODEL_UNAVAILABLE" &&
    error.category !== "PROVIDER_REQUEST_REJECTED";
  const chargedCost = chargeMayHaveOccurred
    ? reservation.estimatedCostMinorUnits
    : null;

  await writeUsageLog({
    workflowId: workflow._id,
    requestId: request.requestId,
    providerAttemptId: reservation.providerAttemptId,
    taskType,
    provider: providerEnum(route.provider),
    modelIdentifier: route.modelIdentifier,
    routeRole,
    attemptNumber,
    outcome: "FAILED",
    usageSource: "UNAVAILABLE",
    estimatedCostMinorUnits: reservation.estimatedCostMinorUnits,
    costMinorUnits: chargedCost,
    costSource: chargeMayHaveOccurred ? "BOUNDED_ESTIMATE" : "UNAVAILABLE",
    currency: reservation.currency,
    errorCategory: error.category,
    httpStatus: error.httpStatus,
  });

  await auditProviderAttempt(
    request,
    workflow,
    reservation.providerAttemptId,
    route,
    routeRole,
    attemptNumber,
    "FAILURE",
    error.category,
  );
  await reconcileProviderAttempt({
    reservationId: reservation.reservationId,
    actualCostMinorUnits: chargedCost,
    targetStatus: chargeMayHaveOccurred ? "COMMITTED" : "RELEASED",
  });
}

function waitBeforeRetry(error, retryIndex, random) {
  const exponentialDelay = Math.min(5000, 250 * 2 ** retryIndex);
  const requestedDelay =
    error.retryAfterMs === null
      ? exponentialDelay
      : Math.min(5000, error.retryAfterMs);
  return Math.min(5000, requestedDelay + Math.floor(random() * 100));
}

async function executeCandidate({
  workflow,
  request,
  route,
  routeRole,
  taskType,
  input,
  promptBuilder,
  outputSchema,
  normalizeOutput = (value) => value,
  registry,
  sleep,
  random,
  onExtraCall,
}) {
  if (registry.isUnavailable(route.provider)) {
    await recordNoCallAttempt({
      workflow,
      request,
      taskType,
      route,
      routeRole,
      attemptNumber: 1,
      category: "PROVIDER_UNAVAILABLE",
    });
    throw new AIProviderError("PROVIDER_UNAVAILABLE", {
      providerUnavailable: true,
    });
  }

  if (!registry.hasCredentials(route.provider)) {
    registry.markUnavailable(route.provider);
    await recordNoCallAttempt({
      workflow,
      request,
      taskType,
      route,
      routeRole,
      attemptNumber: 1,
      category: "PROVIDER_CREDENTIAL_MISSING",
    });
    throw new AIProviderError("PROVIDER_CREDENTIAL_MISSING", {
      providerUnavailable: true,
    });
  }

  let invalidOutput = null;
  let repairCount = 0;
  let retryCount = 0;
  let attemptNumber = 0;

  while (true) {
    attemptNumber += 1;
    const prompt = promptBuilder({ input, invalidOutput });
    const promptBytes =
      Buffer.byteLength(prompt.systemText, "utf8") +
      Buffer.byteLength(prompt.userText, "utf8");
    const reservation = await reserveProviderAttempt({
      workflowId: workflow._id,
      requestId: request.requestId,
      taskType,
      route,
      routeRole,
      attemptNumber,
      promptBytes,
    });

    if (!reservation.allowed) {
      await recordBlockedAttempt({
        workflow,
        request,
        taskType,
        route,
        routeRole,
        attemptNumber,
        reservation,
      });
      throw httpError(
        429,
        "AI_BUDGET_EXCEEDED",
        "The configured AI budget does not have enough remaining capacity.",
      );
    }

    workflow.budgetDecision = "RESERVED";
    await workflow.save();

    await markReservationCalling(reservation.reservationId);
    let response;
    try {
      response = await registry.generate(route.provider, prompt, route);
    } catch (error) {
      const providerError =
        error instanceof AIProviderError
          ? error
          : new AIProviderError("PROVIDER_REQUEST_FAILED", {
              retryable: false,
            });

      if (providerError.providerUnavailable) {
        registry.markUnavailable(route.provider);
      }

      await recordProviderFailure({
        workflow,
        request,
        taskType,
        route,
        routeRole,
        attemptNumber,
        reservation,
        error: providerError,
      });

      if (providerError.retryable && retryCount < route.retryLimit) {
        await sleep(waitBeforeRetry(providerError, retryCount, random));
        retryCount += 1;
        onExtraCall();
        continue;
      }

      throw providerError;
    }

    const validation = validateStructuredOutput(
      response.text,
      outputSchema,
    );
    const validationError = validation.success
      ? null
      : validation.errorCategory;
    await recordProviderResponse({
      workflow,
      request,
      taskType,
      route,
      routeRole,
      attemptNumber,
      reservation,
      response,
      validationError,
    });

    if (validation.success) {
      return {
        data: safeOutputSummary(normalizeOutput(validation.data, input)),
        route,
      };
    }

    if (repairCount >= route.repairLimit) {
      throw httpError(
        503,
        "AI_VALIDATION_FAILED",
        "The provider response did not match the required structured output.",
      );
    }

    invalidOutput = response.text;
    repairCount += 1;
    onExtraCall();
  }
}

function routeCandidateWithSettings(candidate, route) {
  return {
    ...candidate,
    temperature: candidate.temperature ?? route.temperature,
    maxOutputTokens: candidate.maxOutputTokens ?? route.maxOutputTokens,
    timeoutMs: candidate.timeoutMs ?? route.timeoutMs,
    retryLimit: candidate.retryLimit ?? route.retryLimit,
    repairLimit: candidate.repairLimit ?? route.repairLimit,
    safetyReserveBasisPoints:
      candidate.safetyReserveBasisPoints ?? route.safetyReserveBasisPoints,
  };
}

export function createAIGateway({
  providerRegistry,
  routeResolver = resolveTaskRoute,
  sleep = defaultSleep,
  random = Math.random,
}) {
  if (!providerRegistry) {
    throw new TypeError("An AI provider registry is required.");
  }

  async function runStructuredTask({
    workflowType,
    entityType = "NONE",
    entityId = null,
    input,
    request,
    promptVersion,
    promptBuilder,
    outputSchema,
    normalizeOutput,
    compareResults = (primary, verification) =>
      canonicalJson(primary) === canonicalJson(verification),
    evaluateVerification,
    onWorkflowCreated,
    onWorkflowFailure,
    includeBudget = false,
  }) {
    const serializedInput =
      typeof input === "string" ? input : JSON.stringify(input);
    if (typeof serializedInput !== "string") {
      throw httpError(400, "VALIDATION_ERROR", "AI task input is required.");
    }

    const inputBytes = Buffer.byteLength(serializedInput, "utf8");
    if (inputBytes > env.aiMaxInputBytes) {
      throw httpError(
        413,
        "AI_INPUT_TOO_LARGE",
        "The AI task input exceeds the configured limit.",
      );
    }

    const safeRequest = {
      requestId: request?.requestId || randomUUID(),
      user: request?.user || null,
      ip: request?.ip || "",
      get: (name) => request?.get?.(name) || "",
    };
    const workflow = await AIWorkflow.create({
      workflowType,
      entityType,
      entityId,
      submittedBy: safeRequest.user?._id || null,
      requestId: safeRequest.requestId,
      promptVersion,
      status: "PROCESSING",
      inputMetadata: {
        characterCount: [...serializedInput].length,
        byteCount: inputBytes,
      },
      budgetDecision: "NOT_STARTED",
    });

    try {
      await onWorkflowCreated?.(workflow);
      await auditWorkflow(
        safeRequest,
        workflow,
        "AI_WORKFLOW_STARTED",
        "SUCCESS",
        { workflowType: workflow.workflowType },
      );

      const route = await routeResolver(workflowType);
      const candidates = [
        {
          route: routeCandidateWithSettings(route.primary, route),
          routeRole: "PRIMARY",
        },
        ...route.fallback.map((candidate) => ({
          route: routeCandidateWithSettings(candidate, route),
          routeRole: "FALLBACK",
        })),
      ];
      let primaryResult;
      let selectedRoute;
      let lastError;
      let budgetBlockedCount = 0;
      let extraCallCount = 0;
      const onExtraCall = () => {
        extraCallCount += 1;
      };

      for (const candidate of candidates) {
        try {
          const result = await executeCandidate({
            workflow,
            request: safeRequest,
            route: candidate.route,
            routeRole: candidate.routeRole,
            taskType: workflow.workflowType,
            input,
            promptBuilder,
            outputSchema,
            normalizeOutput,
            registry: providerRegistry,
            sleep,
            random,
            onExtraCall,
          });
          primaryResult = result.data;
          selectedRoute = candidate;
          break;
        } catch (error) {
          if (error.code === "AI_BUDGET_RECONCILIATION_REQUIRED") {
            throw error;
          }
          lastError = error;
          if (error.code === "AI_BUDGET_EXCEEDED") {
            budgetBlockedCount += 1;
          }
        }
      }

      if (!primaryResult) {
        const allBudgetBlocked =
          budgetBlockedCount === candidates.length && candidates.length > 0;
        workflow.status = allBudgetBlocked ? "BUDGET_BLOCKED" : "FAILED";
        workflow.errorCode =
          lastError?.code || lastError?.category || "AI_PROVIDER_FAILED";
        workflow.budgetDecision = allBudgetBlocked ? "BLOCKED" : "FAILED";
        workflow.retryCount = extraCallCount;
        await workflow.save();

        if (allBudgetBlocked) {
          await auditWorkflow(
            safeRequest,
            workflow,
            "AI_BUDGET_BLOCKED",
            "FAILURE",
            { workflowType: workflow.workflowType },
          );
          throw lastError;
        }

        await auditWorkflow(
          safeRequest,
          workflow,
          "AI_WORKFLOW_FAILED",
          "FAILURE",
          {
            workflowType: workflow.workflowType,
            errorCategory: workflow.errorCode,
          },
        );
        throw asSafePublicError(lastError);
      }

      workflow.primaryResult = primaryResult;
      workflow.selectedRoute = {
        provider: providerEnum(selectedRoute.route.provider),
        modelIdentifier: selectedRoute.route.modelIdentifier,
        routeRole: selectedRoute.routeRole,
        verifiedAvailableAt: new Date(selectedRoute.route.verifiedAvailableAt),
      };
      workflow.retryCount = extraCallCount;
      workflow.budgetDecision = "RECONCILED";

      if (route.verifier) {
        const verifierRoute = routeCandidateWithSettings(route.verifier, route);
        try {
          const verification = await executeCandidate({
            workflow,
            request: safeRequest,
            route: verifierRoute,
            routeRole: "VERIFIER",
            taskType: workflow.workflowType,
            input,
            promptBuilder,
            outputSchema,
            normalizeOutput,
            registry: providerRegistry,
            sleep,
            random,
            onExtraCall,
          });
          workflow.verificationResult = verification.data;
          workflow.agreement = compareResults(primaryResult, verification.data)
            ? "AGREED"
            : "DISAGREEMENT";
          workflow.status =
            workflow.agreement === "AGREED" ? "SUCCEEDED" : "NEEDS_REVIEW";
        } catch (error) {
          workflow.agreement = "NEEDS_REVIEW";
          workflow.status = "NEEDS_REVIEW";
          if (error.code === "AI_BUDGET_EXCEEDED") {
            workflow.budgetDecision = "BLOCKED";
          }
          if (error.code === "AI_BUDGET_RECONCILIATION_REQUIRED") {
            workflow.budgetDecision = "FAILED";
          }
          workflow.errorCode =
            error.code || error.category || "AI_VERIFICATION_FAILED";
        }
      } else {
        workflow.agreement = "NOT_REQUIRED";
        workflow.status = "SUCCEEDED";
      }

      if (evaluateVerification) {
        const evaluation = evaluateVerification({
          primaryResult,
          verificationResult: workflow.verificationResult,
          agreement: workflow.agreement,
          hasVerifier: Boolean(route.verifier),
          status: workflow.status,
          errorCode: workflow.errorCode,
        });
        workflow.status = evaluation.status;
        workflow.agreement = evaluation.agreement;
        workflow.errorCode = evaluation.errorCode ?? workflow.errorCode;
      }

      workflow.retryCount = extraCallCount;
      await workflow.save();
      await auditWorkflow(
        safeRequest,
        workflow,
        workflow.status === "SUCCEEDED"
          ? "AI_WORKFLOW_COMPLETED"
          : "AI_WORKFLOW_NEEDS_REVIEW",
        workflow.status === "SUCCEEDED" ? "SUCCESS" : "FAILURE",
        {
          workflowType: workflow.workflowType,
          status: workflow.status,
          provider: workflow.selectedRoute.provider,
        },
      );

      return {
        workflowId: workflow._id,
        status: workflow.status,
        result: workflow.primaryResult,
        verificationResult: workflow.verificationResult,
        agreement: workflow.agreement,
        retryCount: workflow.retryCount,
        budgetDecision: workflow.budgetDecision,
        errorCode: workflow.errorCode,
        selectedRoute: workflow.selectedRoute,
        budget: includeBudget ? await getBudgetSnapshot() : undefined,
      };
    } catch (error) {
      const publicError = asSafePublicError(error);
      if (workflow.status === "PROCESSING") {
        workflow.status = "FAILED";
        workflow.errorCode = publicError.code || "AI_WORKFLOW_FAILED";
        if (workflow.budgetDecision === "NOT_STARTED") {
          workflow.budgetDecision = "FAILED";
        }
        await workflow.save();
        await auditWorkflow(
          safeRequest,
          workflow,
          "AI_WORKFLOW_FAILED",
          "FAILURE",
          {
            workflowType: workflow.workflowType,
            errorCategory: workflow.errorCode,
          },
        );
      }

      publicError.workflowId = workflow._id;
      await onWorkflowFailure?.(workflow, publicError);
      throw publicError;
    }
  }

  return {
    async runSmokeTest({ input, request }) {
      if (typeof input !== "string" || input.trim().length === 0) {
        throw httpError(400, "VALIDATION_ERROR", "Smoke-test input is required.");
      }

      const result = await runStructuredTask({
        workflowType: "GATEWAY_SMOKE_TEST",
        input,
        request,
        promptVersion: gatewaySmokeTestPromptVersion,
        promptBuilder: buildGatewaySmokeTestPrompt,
        outputSchema: gatewaySmokeTestOutputSchema,
        includeBudget: true,
      });

      return {
        workflowId: result.workflowId,
        status: result.status,
        result: result.result,
        agreement: result.agreement,
        budget: result.budget,
      };
    },
    runStructuredTask,
  };
}

export const aiGateway = createAIGateway({
  providerRegistry: createProviderRegistry({
    apiKeys: {
      gemini: env.aiGeminiApiKey,
      groq: env.aiGroqApiKey,
      openrouter: env.aiOpenRouterApiKey,
    },
  }),
});
