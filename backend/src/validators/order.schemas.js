import { z } from "zod";
import { ORDER_STATUSES } from "../constants/businessEnums.js";
import {
  objectIdSchema,
  paginationSchema,
} from "./common.schemas.js";

const orderItemSchema = z
  .object({
    productId: objectIdSchema,
    quantity: z.number().int().min(1).max(10000).refine(Number.isSafeInteger),
  })
  .strict();

export const createOrderSchema = z
  .object({
    customerId: objectIdSchema,
    supportAssigneeId: objectIdSchema.optional(),
    items: z
      .array(orderItemSchema)
      .min(1)
      .max(50)
      .refine(
        (items) => new Set(items.map((item) => item.productId)).size === items.length,
        "Each product may appear only once in an order.",
      ),
    idempotencyKey: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9._:-]+$/)
      .optional(),
  })
  .strict();

export const orderListQuerySchema = paginationSchema([
  "createdAt",
  "orderNumber",
  "totalMinorUnits",
  "status",
]).extend({
  status: z.enum(ORDER_STATUSES).optional(),
});

export const orderIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const updateOrderStatusSchema = z
  .object({
    status: z.enum(ORDER_STATUSES),
  })
  .strict();
