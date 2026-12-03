import { Router } from "express";
import {
  getAuditEvents,
  getEntityAuditEvents,
} from "../controllers/auditOperations.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";
import { validateParams } from "../middleware/validateParams.js";
import { validateQuery } from "../middleware/validateQuery.js";
import {
  auditEntityParamSchema,
  auditListQuerySchema,
} from "../validators/audit.schemas.js";

const router = Router();

router.get(
  "/entity/:type/:id",
  authenticate,
  authorizeRoles("ADMIN"),
  validateParams(auditEntityParamSchema),
  validateQuery(auditListQuerySchema),
  getEntityAuditEvents,
);
router.get(
  "/",
  authenticate,
  authorizeRoles("ADMIN"),
  validateQuery(auditListQuerySchema),
  getAuditEvents,
);

export default router;
