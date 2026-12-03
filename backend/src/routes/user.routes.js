import { Router } from "express";
import { authenticate } from "../middleware/authenticate.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";
import { validateParams } from "../middleware/validateParams.js";
import { validateQuery } from "../middleware/validateQuery.js";
import { getCustomers, getUser } from "../controllers/user.controller.js";
import { userIdParamSchema, userListQuerySchema } from "../validators/user.schemas.js";

const router = Router();

router.get(
  "/",
  authenticate,
  authorizeRoles("ADMIN"),
  validateQuery(userListQuerySchema),
  getCustomers,
);
router.get(
  "/:id",
  authenticate,
  validateParams(userIdParamSchema),
  getUser,
);

export default router;
