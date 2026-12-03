import { Router } from "express";
import {
  getDashboard,
  getMyDashboard,
} from "../controllers/dashboard.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";

const router = Router();

router.get("/", authenticate, authorizeRoles("ADMIN"), getDashboard);
router.get(
  "/me",
  authenticate,
  authorizeRoles("CUSTOMER", "SUPPORT_AGENT"),
  getMyDashboard,
);

export default router;
