import dotenv from "dotenv";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config();

const nodeEnv = process.env.NODE_ENV?.trim() || "development";
const allowedNodeEnvironments = new Set(["development", "production", "test"]);

if (!allowedNodeEnvironments.has(nodeEnv)) {
  throw new Error("NODE_ENV must be development, production, or test.");
}

const portValue = process.env.PORT?.trim() || "5000";
const port = Number(portValue);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const rawClientOrigins =
  process.env.CLIENT_ORIGIN?.trim() ||
  (nodeEnv === "development" ? "http://localhost:5173" : "");

if (!rawClientOrigins && nodeEnv === "production") {
  throw new Error("CLIENT_ORIGIN is required in production.");
}

const configuredClientOrigins = rawClientOrigins
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean)
  .map((origin) => {
    let parsedOrigin;

    try {
      parsedOrigin = new URL(origin);
    } catch {
      throw new Error("CLIENT_ORIGIN must contain valid origin URLs.");
    }

    if (
      !["http:", "https:"].includes(parsedOrigin.protocol) ||
      parsedOrigin.origin !== origin.replace(/\/$/, "")
    ) {
      throw new Error("CLIENT_ORIGIN entries must be origins without paths.");
    }

    return parsedOrigin.origin;
  });

const clientOrigins = [...new Set(
  configuredClientOrigins.flatMap((origin) => {
    if (nodeEnv !== "development") {
      return [origin];
    }

    try {
      const parsedOrigin = new URL(origin);
      const alternateOrigins = [parsedOrigin.origin];
      if (parsedOrigin.hostname === "localhost") {
        alternateOrigins.push(`http://127.0.0.1:${parsedOrigin.port || "80"}`);
      } else if (parsedOrigin.hostname === "127.0.0.1") {
        alternateOrigins.push(`http://localhost:${parsedOrigin.port || "80"}`);
      }
      if (
        ["localhost", "127.0.0.1"].includes(parsedOrigin.hostname) &&
        ["5173", "5174", "5175", "5176", "5177", "5178", "5179"].includes(
          parsedOrigin.port,
        )
      ) {
        for (const port of [5173, 5174, 5175, 5176, 5177, 5178, 5179]) {
          alternateOrigins.push(`http://localhost:${port}`);
          alternateOrigins.push(`http://127.0.0.1:${port}`);
        }
      }
      return alternateOrigins
        .filter((candidate) => /^https?:\/\/.+/.test(candidate))
        .map((candidate) => {
          const parsedCandidate = new URL(candidate);
          return parsedCandidate.protocol === "http:" && parsedCandidate.port === "80"
            ? `${parsedCandidate.protocol}//${parsedCandidate.hostname}`
            : parsedCandidate.origin;
        });
    } catch {
      return [origin];
    }
  }),
)];

const mongodbUri = process.env.MONGODB_URI?.trim() || "";

if (
  mongodbUri &&
  !mongodbUri.startsWith("mongodb://") &&
  !mongodbUri.startsWith("mongodb+srv://")
) {
  throw new Error("MONGODB_URI must use mongodb:// or mongodb+srv://.");
}

if (!mongodbUri && nodeEnv === "production") {
  throw new Error("MONGODB_URI is required in production.");
}

const jwtSecret = process.env.JWT_SECRET?.trim() || "";

if (
  jwtSecret.length < 32 ||
  /replace|placeholder|change-me/i.test(jwtSecret)
) {
  throw new Error("JWT_SECRET must be a non-placeholder value of at least 32 characters.");
}

const jwtExpiresIn = process.env.JWT_EXPIRES_IN?.trim() || "1d";

if (!/^[1-9]\d{0,3}[smhd]$/.test(jwtExpiresIn)) {
  throw new Error("JWT_EXPIRES_IN must be a duration such as 15m, 1h, or 1d.");
}

const bcryptSaltRoundsValue = process.env.BCRYPT_SALT_ROUNDS?.trim() || "12";
const bcryptSaltRounds = Number(bcryptSaltRoundsValue);

if (!Number.isInteger(bcryptSaltRounds) || bcryptSaltRounds < 10 || bcryptSaltRounds > 15) {
  throw new Error("BCRYPT_SALT_ROUNDS must be an integer between 10 and 15.");
}

const invoiceUploadDirValue = process.env.INVOICE_UPLOAD_DIR?.trim() || "uploads/invoices";
const backendRoot = fileURLToPath(new URL("../..", import.meta.url));
const invoiceUploadDir = resolve(backendRoot, invoiceUploadDirValue);

const invoiceMaxFileSizeBytesValue =
  process.env.INVOICE_MAX_FILE_SIZE_BYTES?.trim() || "10485760";
const invoiceMaxFileSizeBytes = Number(invoiceMaxFileSizeBytesValue);

if (
  !Number.isSafeInteger(invoiceMaxFileSizeBytes) ||
  invoiceMaxFileSizeBytes < 1024 ||
  invoiceMaxFileSizeBytes > 52428800
) {
  throw new Error("INVOICE_MAX_FILE_SIZE_BYTES must be between 1024 and 52428800.");
}

const invoiceMaxExtractedTextLengthValue =
  process.env.INVOICE_MAX_EXTRACTED_TEXT_LENGTH?.trim() || "100000";
const invoiceMaxExtractedTextLength = Number(invoiceMaxExtractedTextLengthValue);

if (
  !Number.isSafeInteger(invoiceMaxExtractedTextLength) ||
  invoiceMaxExtractedTextLength < 1000 ||
  invoiceMaxExtractedTextLength > 1000000
) {
  throw new Error("INVOICE_MAX_EXTRACTED_TEXT_LENGTH must be between 1000 and 1000000.");
}

const invoiceMaxPdfPagesValue = process.env.INVOICE_MAX_PDF_PAGES?.trim() || "10";
const invoiceMaxPdfPages = Number(invoiceMaxPdfPagesValue);

if (
  !Number.isSafeInteger(invoiceMaxPdfPages) ||
  invoiceMaxPdfPages < 1 ||
  invoiceMaxPdfPages > 100
) {
  throw new Error("INVOICE_MAX_PDF_PAGES must be between 1 and 100.");
}

const invoiceAllowTextValue = process.env.INVOICE_ALLOW_TEXT?.trim().toLowerCase() || "false";

if (!["true", "false"].includes(invoiceAllowTextValue)) {
  throw new Error("INVOICE_ALLOW_TEXT must be true or false.");
}

function optionalSafeInteger(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    return null;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

const aiBudgetPeriod = process.env.AI_BUDGET_PERIOD?.trim().toLowerCase() || "monthly";
const aiBudgetCurrency =
  process.env.AI_BUDGET_CURRENCY?.trim().toUpperCase() || "USD";
const aiMaxInputBytes = optionalSafeInteger("AI_MAX_INPUT_BYTES") ?? 32768;
const aiReservationTtlMs =
  optionalSafeInteger("AI_RESERVATION_TTL_MS") ?? 600000;

export const env = Object.freeze({
  port,
  nodeEnv,
  mongodbUri,
  clientOrigins,
  jwtSecret,
  jwtExpiresIn,
  bcryptSaltRounds,
  invoiceUploadDir,
  invoiceMaxFileSizeBytes,
  invoiceMaxExtractedTextLength,
  invoiceMaxPdfPages,
  invoiceAllowText: invoiceAllowTextValue === "true",
  aiGeminiApiKey: process.env.AI_GEMINI_API_KEY?.trim() || "",
  aiGroqApiKey: process.env.AI_GROQ_API_KEY?.trim() || "",
  aiOpenRouterApiKey: process.env.AI_OPENROUTER_API_KEY?.trim() || "",
  aiRoutesJson: process.env.AI_ROUTES_JSON?.trim() || "",
  aiBudgetLimitMinorUnits: optionalSafeInteger("AI_BUDGET_LIMIT_MINOR_UNITS"),
  aiBudgetWarningMinorUnits: optionalSafeInteger(
    "AI_BUDGET_WARNING_MINOR_UNITS",
  ),
  aiBudgetPeriod: ["daily", "monthly"].includes(aiBudgetPeriod)
    ? aiBudgetPeriod
    : aiBudgetPeriod,
  aiBudgetCurrency,
  aiMaxInputBytes,
  aiReservationTtlMs,
});
