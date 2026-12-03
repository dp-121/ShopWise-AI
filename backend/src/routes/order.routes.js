import { Router } from "express";
import {
  getOrderById,
  getOrders,
  patchOrderStatus,
  postOrder,
} from "../controllers/order.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";
import { validateBody } from "../middleware/validateBody.js";
import { validateParams } from "../middleware/validateParams.js";
import { validateQuery } from "../middleware/validateQuery.js";
import {
  createOrderSchema,
  orderIdParamSchema,
  orderListQuerySchema,
  updateOrderStatusSchema,
} from "../validators/order.schemas.js";

const router = Router();

router.post(
  "/",
  authenticate,
  authorizeRoles("ADMIN"),
  validateBody(createOrderSchema),
  postOrder,
);
router.get("/", authenticate, validateQuery(orderListQuerySchema), getOrders);
router.get(
  "/:id",
  authenticate,
  validateParams(orderIdParamSchema),
  getOrderById,
);
router.patch(
  "/:id/status",
  authenticate,
  authorizeRoles("ADMIN"),
  validateParams(orderIdParamSchema),
  validateBody(updateOrderStatusSchema),
  patchOrderStatus,
);

export default router;
