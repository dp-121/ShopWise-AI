import { Router } from "express";
import {
  getRefundById,
  getRefunds,
  postRefundApproval,
  postRefundEvaluation,
  postRefundRejection,
  postRefundRequest,
} from "../controllers/refund.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { validateBody } from "../middleware/validateBody.js";
import { validateParams } from "../middleware/validateParams.js";
import { validateQuery } from "../middleware/validateQuery.js";
import {
  approveRefundSchema,
  createRefundRequestSchema,
  evaluateRefundSchema,
  refundIdParamSchema,
  refundListQuerySchema,
  rejectRefundSchema,
} from "../validators/refund.schemas.js";

const router = Router();

router.post(
  "/request",
  authenticate,
  validateBody(createRefundRequestSchema),
  postRefundRequest,
);
router.get("/", authenticate, validateQuery(refundListQuerySchema), getRefunds);
router.get(
  "/:id",
  authenticate,
  validateParams(refundIdParamSchema),
  getRefundById,
);
router.post(
  "/:id/analyze",
  authenticate,
  validateParams(refundIdParamSchema),
  validateBody(evaluateRefundSchema),
  postRefundEvaluation,
);
router.post(
  "/:id/approve",
  authenticate,
  validateParams(refundIdParamSchema),
  validateBody(approveRefundSchema),
  postRefundApproval,
);
router.post(
  "/:id/reject",
  authenticate,
  validateParams(refundIdParamSchema),
  validateBody(rejectRefundSchema),
  postRefundRejection,
);

export default router;
