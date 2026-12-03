import { z } from "zod";
import AIModelRoute from "../../models/AIModelRoute.js";
import { env } from "../../config/env.js";
import { httpError } from "../../utils/httpError.js";

const providerSchema = z.enum(["gemini", "groq", "openrouter"]);
export const AI_TASK_TYPES = [
  "GATEWAY_SMOKE_TEST",
  "COMPLAINT_CLASSIFICATION",
  "INVOICE_EXTRACTION",
];
const supportedTaskTypes = new Set(AI_TASK_TYPES);
const pricingSchema = z
  .object({
    inputMinorUnitsPerMillionTokens: z.number().int().positive(),
    outputMinorUnitsPerMillionTokens: z.number().int().positive(),
  })
  .strict();

const candidateSchema = z
  .object({
    provider: providerSchema,
    modelIdentifier: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9._:/-]+$/),
    verifiedAvailableAt: z.string().datetime({ offset: true }),
    pricing: pricingSchema,
  })
  .strict();

const routeConfigSchema = z
  .object({
    primary: candidateSchema,
    verifier: candidateSchema.nullable().optional(),
    fallback: z.array(candidateSchema).max(3).default([]),
    temperature: z.number().min(0).max(2).default(0),
    maxOutputTokens: z.number().int().min(1).max(8192).default(256),
    timeoutMs: z.number().int().min(1000).max(60000).default(15000),
    retryLimit: z.number().int().min(0).max(2).default(1),
    repairLimit: z.number().int().min(0).max(2).default(1),
    safetyReserveBasisPoints: z.number().int().min(10000).max(20000).default(12000),
  })
  .strict();

function routeConfigurationError(code, message) {
  return httpError(503, code, message);
}

function validateVerificationDates(route) {
  const candidates = [
    route.primary,
    ...(route.verifier ? [route.verifier] : []),
    ...route.fallback,
  ];

  if (
    candidates.some(
      (candidate) => new Date(candidate.verifiedAvailableAt).getTime() > Date.now(),
    )
  ) {
    throw routeConfigurationError(
      "AI_ROUTE_CONFIGURATION_INVALID",
      "A configured provider route has not yet reached its verification date.",
    );
  }

  if (
    route.verifier &&
    route.verifier.provider === route.primary.provider
  ) {
    throw routeConfigurationError(
      "AI_ROUTE_CONFIGURATION_INVALID",
      "The verifier must use a different provider from the primary route.",
    );
  }
}

function parseEnvironmentRoute(taskType) {
  if (!env.aiRoutesJson) {
    throw routeConfigurationError(
      "AI_ROUTE_NOT_CONFIGURED",
      "No verified route is configured for this AI task.",
    );
  }

  let configuration;
  try {
    configuration = JSON.parse(env.aiRoutesJson);
  } catch {
    throw routeConfigurationError(
      "AI_ROUTE_CONFIGURATION_INVALID",
      "The AI route configuration is not valid JSON.",
    );
  }

  const taskConfiguration = configuration?.[taskType];
  if (!taskConfiguration) {
    throw routeConfigurationError(
      "AI_ROUTE_NOT_CONFIGURED",
      "No verified route is configured for this AI task.",
    );
  }

  const result = routeConfigSchema.safeParse(taskConfiguration);
  if (!result.success) {
    throw routeConfigurationError(
      "AI_ROUTE_CONFIGURATION_INVALID",
      "The configured AI route has invalid or unsupported fields.",
    );
  }

  validateVerificationDates(result.data);
  return result.data;
}

function databaseCandidate(record) {
  return {
    provider: record.provider.toLowerCase(),
    modelIdentifier: record.modelIdentifier,
    verifiedAvailableAt: record.verifiedAvailableAt.toISOString(),
    pricing: record.pricing.toObject(),
    temperature: record.temperature,
    maxOutputTokens: record.maxOutputTokens,
    timeoutMs: record.timeoutMs,
    retryLimit: record.retryLimit,
    repairLimit: record.repairLimit,
    safetyReserveBasisPoints: record.safetyReserveBasisPoints,
  };
}

async function routeFromDatabase(taskType) {
  const records = await AIModelRoute.find({ taskType }).sort({
    routeRole: 1,
    priority: 1,
  });

  if (records.length === 0) {
    return null;
  }

  const primaries = records.filter(
    (record) => record.routeRole === "PRIMARY" && record.enabled,
  );
  const verifiers = records.filter(
    (record) => record.routeRole === "VERIFIER" && record.enabled,
  );

  if (primaries.length !== 1 || verifiers.length > 1) {
    throw routeConfigurationError(
      "AI_ROUTE_CONFIGURATION_INVALID",
      "The database route must have one enabled primary and at most one enabled verifier.",
    );
  }

  const primary = databaseCandidate(primaries[0]);
  const verifier = verifiers[0] ? databaseCandidate(verifiers[0]) : null;
  const fallbacks = records
    .filter((record) => record.routeRole === "FALLBACK" && record.enabled)
    .sort((left, right) => left.priority - right.priority)
    .map(databaseCandidate);

  const result = routeConfigSchema.safeParse({
    primary: {
      provider: primary.provider,
      modelIdentifier: primary.modelIdentifier,
      verifiedAvailableAt: primary.verifiedAvailableAt,
      pricing: primary.pricing,
    },
    verifier: verifier
      ? {
          provider: verifier.provider,
          modelIdentifier: verifier.modelIdentifier,
          verifiedAvailableAt: verifier.verifiedAvailableAt,
          pricing: verifier.pricing,
        }
      : null,
    fallback: fallbacks.map((candidate) => ({
      provider: candidate.provider,
      modelIdentifier: candidate.modelIdentifier,
      verifiedAvailableAt: candidate.verifiedAvailableAt,
      pricing: candidate.pricing,
    })),
    temperature: primary.temperature,
    maxOutputTokens: primary.maxOutputTokens,
    timeoutMs: primary.timeoutMs,
    retryLimit: primary.retryLimit,
    repairLimit: primary.repairLimit,
    safetyReserveBasisPoints: primary.safetyReserveBasisPoints,
  });

  if (!result.success) {
    throw routeConfigurationError(
      "AI_ROUTE_CONFIGURATION_INVALID",
      "The database route contains invalid or unsupported settings.",
    );
  }

  validateVerificationDates(result.data);
  return {
    ...result.data,
    primary: { ...result.data.primary, ...primary },
    verifier: result.data.verifier
      ? { ...result.data.verifier, ...verifier }
      : null,
    fallback: result.data.fallback.map((candidate, index) => ({
      ...candidate,
      ...fallbacks[index],
    })),
  };
}

export async function resolveTaskRoute(taskType) {
  if (!supportedTaskTypes.has(taskType)) {
    throw httpError(
      400,
      "AI_TASK_NOT_SUPPORTED",
      "This AI task is not implemented in the current phase.",
    );
  }

  let databaseRoute;
  try {
    databaseRoute = await routeFromDatabase(taskType);
  } catch (error) {
    if (error.statusCode) {
      throw error;
    }

    throw routeConfigurationError(
      "AI_ROUTE_LOOKUP_FAILED",
      "The configured AI route could not be loaded.",
    );
  }

  return databaseRoute || parseEnvironmentRoute(taskType);
}

function routeSnapshot(taskType, source, routeRole, candidate, enabled) {
  const pricing = candidate.pricing;
  const pricingAvailable =
    Number.isSafeInteger(pricing?.inputMinorUnitsPerMillionTokens) &&
    Number.isSafeInteger(pricing?.outputMinorUnitsPerMillionTokens);

  return {
    taskType,
    source,
    currency: env.aiBudgetCurrency,
    routeRole,
    provider: candidate.provider.toUpperCase(),
    modelIdentifier: candidate.modelIdentifier,
    enabled,
    verifiedAvailableAt: candidate.verifiedAvailableAt,
    pricingAvailable,
    pricing: pricingAvailable
      ? {
          inputMinorUnitsPerMillionTokens:
            pricing.inputMinorUnitsPerMillionTokens,
          outputMinorUnitsPerMillionTokens:
            pricing.outputMinorUnitsPerMillionTokens,
        }
      : null,
  };
}

export async function listTaskRouteSnapshots() {
  const snapshots = [];

  for (const taskType of AI_TASK_TYPES) {
    const records = await AIModelRoute.find({ taskType }).sort({
      routeRole: 1,
      priority: 1,
    });

    if (records.length > 0) {
      let configurationError = null;
      try {
        await routeFromDatabase(taskType);
      } catch (error) {
        configurationError = error.code || "AI_ROUTE_LOOKUP_FAILED";
      }

      snapshots.push({
        taskType,
        source: "DATABASE",
        configured: configurationError === null,
        configurationError,
        routes: records.map((record) =>
          routeSnapshot(
            taskType,
            "DATABASE",
            record.routeRole,
            {
              provider: record.provider,
              modelIdentifier: record.modelIdentifier,
              verifiedAvailableAt: record.verifiedAvailableAt,
              pricing: record.pricing,
            },
            record.enabled,
          ),
        ),
      });
      continue;
    }

    try {
      const route = parseEnvironmentRoute(taskType);
      const candidates = [
        ["PRIMARY", route.primary],
        ...(route.verifier ? [["VERIFIER", route.verifier]] : []),
        ...route.fallback.map((candidate) => ["FALLBACK", candidate]),
      ];
      snapshots.push({
        taskType,
        source: "ENVIRONMENT",
        configured: true,
        configurationError: null,
        routes: candidates.map(([routeRole, candidate]) =>
          routeSnapshot(taskType, "ENVIRONMENT", routeRole, candidate, true),
        ),
      });
    } catch (error) {
      if (
        error.code !== "AI_ROUTE_NOT_CONFIGURED" &&
        error.code !== "AI_ROUTE_CONFIGURATION_INVALID"
      ) {
        throw error;
      }
      snapshots.push({
        taskType,
        source: "ENVIRONMENT",
        configured: false,
        configurationError: error.code,
        routes: [],
      });
    }
  }

  return snapshots;
}

export function validateEnvironmentRouteConfiguration(rawConfiguration) {
  let configuration;
  try {
    configuration = JSON.parse(rawConfiguration);
  } catch {
    return { success: false, code: "AI_ROUTE_CONFIGURATION_INVALID" };
  }

  if (
    !configuration ||
    typeof configuration !== "object" ||
    Array.isArray(configuration) ||
    Object.keys(configuration).some((taskType) => !supportedTaskTypes.has(taskType))
  ) {
    return { success: false, code: "AI_TASK_NOT_SUPPORTED" };
  }

  const normalizedConfiguration = {};
  for (const [taskType, taskConfiguration] of Object.entries(configuration)) {
    const result = routeConfigSchema.safeParse(taskConfiguration);
    if (!result.success) {
      return { success: false, code: "AI_ROUTE_CONFIGURATION_INVALID" };
    }

    try {
      validateVerificationDates(result.data);
    } catch {
      return { success: false, code: "AI_ROUTE_CONFIGURATION_INVALID" };
    }
    normalizedConfiguration[taskType] = result.data;
  }

  if (Object.keys(configuration).length === 0) {
    return { success: false, code: "AI_ROUTE_CONFIGURATION_INVALID" };
  }

  return { success: true, data: normalizedConfiguration };
}
