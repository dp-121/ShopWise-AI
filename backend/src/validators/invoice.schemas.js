import { z } from "zod";
import { INVOICE_VALIDATION_STATUSES } from "../constants/businessEnums.js";
import { objectIdSchema, paginationSchema } from "./common.schemas.js";

const optionalObjectIdSchema = z.preprocess(
  (value) => (value === "" ? undefined : value),
  objectIdSchema.optional(),
);

export const invoiceUploadFieldsSchema = z
  .object({
    customerId: optionalObjectIdSchema,
    orderId: optionalObjectIdSchema,
  })
  .strict();

export const invoiceIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const invoiceListQuerySchema = paginationSchema([
  "createdAt",
  "fileSize",
  "documentStatus",
  "validationStatus",
]).extend({
  validationStatus: z.enum(INVOICE_VALIDATION_STATUSES).optional(),
});

export const associateInvoiceOrderSchema = z
  .object({
    orderId: objectIdSchema,
  })
  .strict();
