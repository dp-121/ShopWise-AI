import { z } from "zod";
import {
  REFUND_REASON_CODES,
  REFUND_REQUEST_STATUSES,
} from "../constants/businessEnums.js";
import { objectIdSchema, paginationSchema } from "./common.schemas.js";

const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/);

export const createRefundRequestSchema = z
  .object({
    orderId: objectIdSchema,
    requestedMinorUnits: z.number().int().safe().positive(),
    reason: z.string().trim().min(3).max(1000),
    idempotencyKey: idempotencyKeySchema,
  })
  .strict();

export const refundIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const evaluateRefundSchema = z.object({}).strict().optional();

export const approveRefundSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    expectedStatus: z.enum(REFUND_REQUEST_STATUSES),
  })
  .strict();

export const rejectRefundSchema = z
  .object({
    expectedStatus: z.literal("NEEDS_REVIEW"),
    reasonCode: z.enum(REFUND_REASON_CODES).default("ADMIN_REJECTED"),
  })
  .strict();

export const refundListQuerySchema = paginationSchema([
  "createdAt",
  "requestNumber",
  "requestedMinorUnits",
]).extend({
  status: z.enum(REFUND_REQUEST_STATUSES).optional(),
  orderId: objectIdSchema.optional(),
});
