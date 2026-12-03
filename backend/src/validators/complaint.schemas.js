import { z } from "zod";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_SEVERITIES,
  COMPLAINT_STATUSES,
} from "../constants/businessEnums.js";
import { objectIdSchema, paginationSchema } from "./common.schemas.js";

export const createComplaintSchema = z
  .object({
    customerId: objectIdSchema.optional(),
    orderId: objectIdSchema.optional(),
    title: z.string().trim().min(3).max(160),
    description: z.string().trim().min(10).max(5000),
    category: z.enum(COMPLAINT_CATEGORIES),
    severity: z.enum(COMPLAINT_SEVERITIES),
    assigneeId: objectIdSchema.optional(),
  })
  .strict();

export const complaintListQuerySchema = paginationSchema([
  "createdAt",
  "status",
  "severity",
]).extend({
  status: z.enum(COMPLAINT_STATUSES).optional(),
  category: z.enum(COMPLAINT_CATEGORIES).optional(),
  orderId: objectIdSchema.optional(),
});

export const complaintIdParamSchema = z.object({ id: objectIdSchema }).strict();

export const classifyComplaintBodySchema = z.object({}).strict().optional().default({});

export const updateComplaintStatusSchema = z
  .object({
    status: z.enum(COMPLAINT_STATUSES),
    resolutionSummary: z.string().trim().max(2000).optional(),
    assigneeId: objectIdSchema.nullable().optional(),
  })
  .strict();
