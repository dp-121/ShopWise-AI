import { z } from "zod";
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_SEVERITIES,
} from "../../constants/businessEnums.js";

const complaintMissingFieldSchema = z.enum([
  "orderId",
  "productDetails",
  "issueDate",
  "resolutionPreference",
  "additionalEvidence",
]);

const invoiceFieldNames = [
  "invoiceNumber",
  "invoiceDate",
  "sellerName",
  "buyerName",
  "currency",
  "subtotal",
  "tax",
  "total",
  "lineItems",
  "orderId",
  "orderReference",
];
const invoiceMissingFieldSchema = z.enum(invoiceFieldNames);
const invoiceTextValueSchema = z.string().trim().min(1).max(240).nullable();
const supportedCurrencyCodes = new Set(Intl.supportedValuesOf("currency"));

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const invoiceDateSchema = z
  .object({
    originalValue: invoiceTextValueSchema,
    isoDate: z.string().refine(isIsoDate).nullable(),
  })
  .strict()
  .refine((value) => value.originalValue !== null || value.isoDate === null);

const invoiceMoneySchema = z
  .object({
    originalValue: invoiceTextValueSchema,
    minorUnits: z.number().int().safe().min(0).nullable(),
  })
  .strict()
  .refine((value) => value.originalValue !== null || value.minorUnits === null);

const invoicePartySchema = z
  .object({
    name: invoiceTextValueSchema,
    address: invoiceTextValueSchema,
    taxId: invoiceTextValueSchema,
  })
  .strict();

const invoiceCurrencySchema = z
  .object({
    originalValue: invoiceTextValueSchema,
    code: z
      .string()
      .refine((value) => supportedCurrencyCodes.has(value))
      .nullable(),
  })
  .strict()
  .refine((value) => value.originalValue !== null || value.code === null);

const invoiceLineItemSchema = z
  .object({
    description: z.string().trim().min(1).max(240),
    quantity: z.number().positive().max(1_000_000).nullable(),
    unitPrice: invoiceMoneySchema,
    lineTotal: invoiceMoneySchema,
  })
  .strict();

const invoiceContradictionSchema = z
  .object({
    field: invoiceMissingFieldSchema,
    code: z.enum([
      "CONFLICTING_VALUES",
      "TOTALS_INCONSISTENT",
      "AMBIGUOUS_VALUE",
    ]),
    values: z.array(z.string().trim().min(1).max(120)).min(1).max(4),
  })
  .strict();

const invoiceEvidenceSchema = z
  .object({
    field: invoiceMissingFieldSchema,
    section: z.enum([
      "HEADER",
      "SELLER_BLOCK",
      "BUYER_BLOCK",
      "ORDER_REFERENCE",
      "LINE_ITEMS",
      "TOTALS",
      "FOOTER",
      "OTHER",
    ]),
  })
  .strict();

export const complaintClassificationOutputSchema = z
  .object({
    category: z.enum(COMPLAINT_CATEGORIES),
    severity: z.enum(COMPLAINT_SEVERITIES),
    missingFields: z
      .array(complaintMissingFieldSchema)
      .max(5)
      .refine((fields) => new Set(fields).size === fields.length),
    confidence: z.number().min(0).max(1),
    reason: z.string().trim().min(1).max(500),
    requiresHumanReview: z.boolean(),
    evidence: z.array(z.string().trim().min(1).max(240)).max(5),
  })
  .strict();

export const invoiceExtractionOutputSchema = z
  .object({
    invoiceNumber: invoiceTextValueSchema,
    invoiceDate: invoiceDateSchema,
    seller: invoicePartySchema,
    buyer: invoicePartySchema,
    currency: invoiceCurrencySchema,
    subtotal: invoiceMoneySchema,
    tax: invoiceMoneySchema,
    total: invoiceMoneySchema,
    lineItems: z.array(invoiceLineItemSchema).max(100),
    orderReference: invoiceTextValueSchema,
    missingFields: z
      .array(invoiceMissingFieldSchema)
      .max(invoiceFieldNames.length)
      .refine((fields) => new Set(fields).size === fields.length),
    contradictions: z.array(invoiceContradictionSchema).max(20),
    confidence: z.number().min(0).max(1),
    requiresHumanReview: z.boolean(),
    evidence: z.array(invoiceEvidenceSchema).max(40),
  })
  .strict();

export const gatewaySmokeTestOutputSchema = z
  .object({
    status: z.enum(["OK", "NOT_OK"]),
    providerResponseReceived: z.boolean(),
  })
  .strict();

export function validateStructuredOutput(text, schema) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { success: false, errorCategory: "MALFORMED_JSON" };
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    return { success: false, errorCategory: "SCHEMA_VALIDATION_FAILED" };
  }

  return { success: true, data: result.data };
}
