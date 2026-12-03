import { Router } from "express";
import {
  getAIBudgetSnapshot,
  getAIOperationsSummarySnapshot,
  getAIReservationOperations,
  getAIRouteOperationsSnapshot,
  getAIUsage,
  getAIWorkflow,
  getAIWorkflowOperations,
  getAIWorkflowOperationsDetail,
  getAIWorkflows,
} from "../controllers/aiOperations.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";
import { validateParams } from "../middleware/validateParams.js";
import { validateQuery } from "../middleware/validateQuery.js";
import {
  aiUsageQuerySchema,
  aiOperationsSummaryQuerySchema,
  aiOperationsWorkflowListQuerySchema,
  aiWorkflowIdParamSchema,
  aiWorkflowListQuerySchema,
  aiReservationListQuerySchema,
} from "../validators/ai.schemas.js";

const router = Router();

router.get(
  "/operations/summary",
  authenticate,
  authorizeRoles("ADMIN"),
  validateQuery(aiOperationsSummaryQuerySchema),
  getAIOperationsSummarySnapshot,
);
router.get(
  "/operations/workflows",
  authenticate,
  authorizeRoles("ADMIN"),
  validateQuery(aiOperationsWorkflowListQuerySchema),
  getAIWorkflowOperations,
);
router.get(
  "/operations/workflows/:id",
  authenticate,
  authorizeRoles("ADMIN"),
  validateParams(aiWorkflowIdParamSchema),
  getAIWorkflowOperationsDetail,
);
router.get(
  "/operations/routes",
  authenticate,
  authorizeRoles("ADMIN"),
  getAIRouteOperationsSnapshot,
);
router.get(
  "/operations/reservations",
  authenticate,
  authorizeRoles("ADMIN"),
  validateQuery(aiReservationListQuerySchema),
  getAIReservationOperations,
);
router.get(
  "/workflows",
  authenticate,
  authorizeRoles("ADMIN"),
  validateQuery(aiWorkflowListQuerySchema),
  getAIWorkflows,
);
router.get(
  "/workflows/:id",
  authenticate,
  validateParams(aiWorkflowIdParamSchema),
  getAIWorkflow,
);
router.get(
  "/usage",
  authenticate,
  authorizeRoles("ADMIN"),
  validateQuery(aiUsageQuerySchema),
  getAIUsage,
);
router.get(
  "/budget",
  authenticate,
  authorizeRoles("ADMIN"),
  getAIBudgetSnapshot,
);

export default router;
