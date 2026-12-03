import { z } from "zod";
import { objectIdSchema } from "./common.schemas.js";

const utcDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "Must be a valid UTC calendar date.");

export const auditListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    actorId: objectIdSchema.optional(),
    action: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/).optional(),
    entityType: z
      .enum([
        "PRODUCT",
        "ORDER",
        "COMPLAINT",
        "INVOICE",
        "AI_WORKFLOW",
        "REFUND_REQUEST",
        "REFUND",
      ])
      .optional(),
    entityId: objectIdSchema.optional(),
    outcome: z.enum(["SUCCESS", "FAILURE"]).optional(),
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

export const auditEntityParamSchema = z
  .object({
    type: z.enum([
      "PRODUCT",
      "ORDER",
      "COMPLAINT",
      "INVOICE",
      "AI_WORKFLOW",
      "REFUND_REQUEST",
      "REFUND",
    ]),
    id: objectIdSchema,
  })
  .strict();
