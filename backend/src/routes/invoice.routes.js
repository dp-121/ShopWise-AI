import { Router } from "express";
import {
  getInvoiceById,
  getInvoices,
  postInvoiceAnalysis,
  patchInvoiceOrder,
  postInvoice,
} from "../controllers/invoice.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";
import {
  aiExecutionRateLimit,
  invoiceUploadRateLimit,
} from "../middleware/rateLimit.js";
import { invoiceUpload } from "../middleware/invoiceUpload.js";
import { validateBody } from "../middleware/validateBody.js";
import { validateParams } from "../middleware/validateParams.js";
import { validateQuery } from "../middleware/validateQuery.js";
import {
  associateInvoiceOrderSchema,
  invoiceIdParamSchema,
  invoiceListQuerySchema,
} from "../validators/invoice.schemas.js";

const router = Router();

router.post(
  "/",
  invoiceUploadRateLimit,
  authenticate,
  authorizeRoles("CUSTOMER", "ADMIN", "SUPPORT_AGENT"),
  invoiceUpload,
  postInvoice,
);
router.get("/", authenticate, validateQuery(invoiceListQuerySchema), getInvoices);
router.get(
  "/:id",
  authenticate,
  validateParams(invoiceIdParamSchema),
  getInvoiceById,
);
router.post(
  "/:id/analyze",
  aiExecutionRateLimit,
  authenticate,
  validateParams(invoiceIdParamSchema),
  postInvoiceAnalysis,
);
router.patch(
  "/:id/order",
  authenticate,
  validateParams(invoiceIdParamSchema),
  validateBody(associateInvoiceOrderSchema),
  patchInvoiceOrder,
);

export default router;
