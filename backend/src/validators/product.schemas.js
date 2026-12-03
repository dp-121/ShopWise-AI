import { z } from "zod";
import { PRODUCT_STATUSES } from "../constants/businessEnums.js";
import { objectIdSchema, paginationSchema } from "./common.schemas.js";

const safeInteger = z.number().int().min(0).refine(Number.isSafeInteger);
const skuSchema = z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).transform((sku) => sku.toUpperCase());

export const createProductSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().min(1).max(4000),
    sku: skuSchema,
    priceMinorUnits: safeInteger,
    currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
    stockQuantity: safeInteger,
    category: z.string().trim().min(1).max(80),
  })
  .strict();

export const updateProductSchema = createProductSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, "At least one editable field is required.");

export const productListQuerySchema = paginationSchema([
  "createdAt",
  "name",
  "priceMinorUnits",
  "stockQuantity",
  "sku",
]).extend({
  q: z.string().trim().min(1).max(100).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  status: z.enum(PRODUCT_STATUSES).optional(),
});

export const idParamSchema = z.object({ id: objectIdSchema }).strict();
