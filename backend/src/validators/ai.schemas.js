import { z } from "zod";
import { objectIdSchema } from "./common.schemas.js";

export const aiWorkflowListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    workflowType: z.literal("GATEWAY_SMOKE_TEST").optional(),
    status: z
      .enum([
        "PROCESSING",
        "SUCCEEDED",
        "NEEDS_REVIEW",
        "FAILED",
        "BUDGET_BLOCKED",
      ])
      .optional(),
  })
  .strict();

export const aiWorkflowIdParamSchema = z
  .object({ id: objectIdSchema })
  .strict();

const utcDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Must be a valid UTC calendar date.");

function withDateRangeValidation(schema) {
  return schema.superRefine((query, context) => {
    if (Boolean(query.from) !== Boolean(query.to)) {
      context.addIssue({
        code: "custom",
        message: "Both from and to dates are required together.",
        path: ["from"],
      });
      return;
    }

    if (query.from && query.from > query.to) {
      context.addIssue({
        code: "custom",
        message: "The from date must not be after the to date.",
        path: ["from"],
      });
    }
  });
}

export const aiOperationsSummaryQuerySchema = withDateRangeValidation(
  z
    .object({
      from: utcDateSchema.optional(),
      to: utcDateSchema.optional(),
    })
    .strict(),
);

export const aiOperationsWorkflowListQuerySchema = withDateRangeValidation(
  z
    .object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
      workflowType: z
        .enum([
          "GATEWAY_SMOKE_TEST",
          "COMPLAINT_CLASSIFICATION",
          "INVOICE_EXTRACTION",
        ])
        .optional(),
      status: z
        .enum([
          "PROCESSING",
          "SUCCEEDED",
          "NEEDS_REVIEW",
          "FAILED",
          "BUDGET_BLOCKED",
        ])
        .optional(),
      from: utcDateSchema.optional(),
      to: utcDateSchema.optional(),
    })
    .strict(),
);

export const aiUsageQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    provider: z.enum(["GEMINI", "GROQ", "OPENROUTER"]).optional(),
    taskType: z
      .enum([
        "GATEWAY_SMOKE_TEST",
        "COMPLAINT_CLASSIFICATION",
        "INVOICE_EXTRACTION",
      ])
      .optional(),
    outcome: z.enum(["SUCCESS", "FAILED", "BLOCKED"]).optional(),
    from: utcDateSchema.optional(),
    to: utcDateSchema.optional(),
  })
  .strict()
  .superRefine((query, context) => {
    if (Boolean(query.from) !== Boolean(query.to)) {
      context.addIssue({
        code: "custom",
        message: "Both from and to dates are required together.",
        path: ["from"],
      });
    } else if (query.from && query.from > query.to) {
      context.addIssue({
        code: "custom",
        message: "The from date must not be after the to date.",
        path: ["from"],
      });
    }
  });

export const aiReservationListQuerySchema = withDateRangeValidation(
  z
    .object({
      page: z.coerce.number().int().min(1).max(100000).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
      status: z
        .enum([
          "RESERVING",
          "RESERVED",
          "CALLING",
          "RECONCILING",
          "COMMITTED",
          "RELEASED",
          "EXPIRED",
          "FAILED",
        ])
        .optional(),
      from: utcDateSchema.optional(),
      to: utcDateSchema.optional(),
    })
    .strict(),
);
