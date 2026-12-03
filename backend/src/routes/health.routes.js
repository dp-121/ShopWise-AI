import { Router } from "express";
import {
  getHealth,
  getReadiness,
} from "../controllers/health.controller.js";

const healthRouter = Router();

healthRouter.get("/health", getHealth);
healthRouter.get("/ready", getReadiness);

export default healthRouter;
