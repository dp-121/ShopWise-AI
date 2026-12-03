import { Router } from "express";
import {
  getComplaintById,
  getComplaints,
  patchComplaintStatus,
  postComplaintClassification,
  postComplaint,
} from "../controllers/complaint.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";
import { aiExecutionRateLimit } from "../middleware/rateLimit.js";
import { validateBody } from "../middleware/validateBody.js";
import { validateParams } from "../middleware/validateParams.js";
import { validateQuery } from "../middleware/validateQuery.js";
import {
  complaintIdParamSchema,
  complaintListQuerySchema,
  classifyComplaintBodySchema,
  createComplaintSchema,
  updateComplaintStatusSchema,
} from "../validators/complaint.schemas.js";

const router = Router();

router.post(
  "/",
  authenticate,
  authorizeRoles("CUSTOMER", "ADMIN", "SUPPORT_AGENT"),
  validateBody(createComplaintSchema),
  postComplaint,
);
router.get(
  "/",
  authenticate,
  validateQuery(complaintListQuerySchema),
  getComplaints,
);
router.get(
  "/:id",
  authenticate,
  validateParams(complaintIdParamSchema),
  getComplaintById,
);
router.post(
  "/:id/classify",
  aiExecutionRateLimit,
  authenticate,
  validateParams(complaintIdParamSchema),
  validateBody(classifyComplaintBodySchema),
  postComplaintClassification,
);
router.patch(
  "/:id/status",
  authenticate,
  authorizeRoles("ADMIN", "SUPPORT_AGENT"),
  validateParams(complaintIdParamSchema),
  validateBody(updateComplaintStatusSchema),
  patchComplaintStatus,
);

export default router;
