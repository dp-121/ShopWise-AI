import cors from "cors";
import express from "express";
import helmet from "helmet";
import morgan from "morgan";
import { env } from "./config/env.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { notFound } from "./middleware/notFound.js";
import { requestId } from "./middleware/requestId.js";
import authRouter from "./routes/auth.routes.js";
import auditRouter from "./routes/audit.routes.js";
import complaintRouter from "./routes/complaint.routes.js";
import dashboardRouter from "./routes/dashboard.routes.js";
import healthRouter from "./routes/health.routes.js";
import aiRouter from "./routes/ai.routes.js";
import invoiceRouter from "./routes/invoice.routes.js";
import orderRouter from "./routes/order.routes.js";
import productRouter from "./routes/product.routes.js";
import refundRouter from "./routes/refund.routes.js";
import userRouter from "./routes/user.routes.js";

const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: env.clientOrigins }));
app.use(requestId);

if (env.nodeEnv === "development") {
  app.use(morgan("dev"));
}

app.use(express.json({ limit: "1mb" }));
app.use("/api/v1", healthRouter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/products", productRouter);
app.use("/api/v1/users", userRouter);
app.use("/api/v1/orders", orderRouter);
app.use("/api/v1/refunds", refundRouter);
app.use("/api/v1/complaints", complaintRouter);
app.use("/api/v1/invoices", invoiceRouter);
app.use("/api/v1/ai", aiRouter);
app.use("/api/v1/audit", auditRouter);
app.use("/api/v1/dashboard", dashboardRouter);
app.use(notFound);
app.use(errorHandler);

export default app;
