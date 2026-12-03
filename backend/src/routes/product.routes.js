import { Router } from "express";
import {
  deleteProduct,
  getProducts,
  postProduct,
  putProduct,
} from "../controllers/product.controller.js";
import { authenticate } from "../middleware/authenticate.js";
import { authorizeRoles } from "../middleware/authorizeRoles.js";
import { validateBody } from "../middleware/validateBody.js";
import { validateParams } from "../middleware/validateParams.js";
import { validateQuery } from "../middleware/validateQuery.js";
import {
  createProductSchema,
  idParamSchema,
  productListQuerySchema,
  updateProductSchema,
} from "../validators/product.schemas.js";

const router = Router();

router.get("/", authenticate, validateQuery(productListQuerySchema), getProducts);
router.post(
  "/",
  authenticate,
  authorizeRoles("ADMIN"),
  validateBody(createProductSchema),
  postProduct,
);
router.put(
  "/:id",
  authenticate,
  authorizeRoles("ADMIN"),
  validateParams(idParamSchema),
  validateBody(updateProductSchema),
  putProduct,
);
router.delete(
  "/:id",
  authenticate,
  authorizeRoles("ADMIN"),
  validateParams(idParamSchema),
  deleteProduct,
);

export default router;
