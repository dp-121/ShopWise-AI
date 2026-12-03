import multer from "multer";
import { basename } from "node:path";
import { env } from "../config/env.js";
import { httpError } from "../utils/httpError.js";
import {
  authorizeInvoiceUploadFields,
  recordUploadRejection,
} from "../services/invoice/invoice.service.js";
import {
  getInvoiceExtension,
  getMimeTypeForExtension,
  isSupportedInvoiceMimeType,
} from "../services/invoice/fileTypes.js";
import {
  createInvoiceStorageKey,
  ensureInvoiceStorageDirectory,
  removeInvoiceFile,
} from "../services/invoice/storage.service.js";
import { invoiceUploadFieldsSchema } from "../validators/invoice.schemas.js";

const securityRejectionCodes = new Set([
  "FORBIDDEN",
  "ORDER_NOT_FOUND",
  "CUSTOMER_REQUIRED",
  "CUSTOMER_NOT_FOUND",
  "VALIDATION_ERROR",
  "PROTECTED_FIELD",
  "INVALID_FILENAME",
  "UNSUPPORTED_FILE_TYPE",
  "FILE_TYPE_MISMATCH",
  "FILE_TOO_LARGE",
  "UNEXPECTED_FILE",
  "INVALID_MULTIPART",
  "MULTIPART_FIELDS_AFTER_FILE",
]);

function fieldsFingerprint(fields) {
  const sortedEntries = Object.entries(fields || {}).sort(([left], [right]) =>
    left.localeCompare(right),
  );
  return JSON.stringify(sortedEntries);
}

function validateFilename(fileName) {
  if (
    typeof fileName !== "string" ||
    fileName.length < 1 ||
    fileName.length > 255 ||
    fileName !== fileName.trim() ||
    fileName === "." ||
    fileName === ".." ||
    /[\\/\u0000-\u001f\u007f]/.test(fileName) ||
    basename(fileName) !== fileName
  ) {
    throw httpError(400, "INVALID_FILENAME", "The uploaded filename is invalid.");
  }
}

function validateUploadFields(request) {
  const parsed = invoiceUploadFieldsSchema.safeParse(request.body);
  if (!parsed.success) {
    throw httpError(
      400,
      "VALIDATION_ERROR",
      "Invoice upload fields are invalid.",
      parsed.error.issues.map((issue) => ({
        field: issue.path.join("."),
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}

const storage = multer.diskStorage({
  destination(_request, _file, callback) {
    ensureInvoiceStorageDirectory(callback);
  },
  filename(request, _file, callback) {
    try {
      callback(null, createInvoiceStorageKey(request.invoiceMimeType));
    } catch {
      callback(new Error("Invoice storage is unavailable."));
    }
  },
});

const upload = multer({
  storage,
  preservePath: true,
  limits: {
    fileSize: env.invoiceMaxFileSizeBytes,
    files: 1,
    fields: 2,
    fieldNameSize: 100,
    fieldSize: 1024,
    parts: 3,
  },
  fileFilter(request, file, callback) {
    try {
      validateFilename(file.originalname);
      const extension = getInvoiceExtension(file.originalname);
      const extensionMimeType = getMimeTypeForExtension(extension, env.invoiceAllowText);
      const suppliedMimeType = file.mimetype?.toLowerCase();

      if (!extensionMimeType || !isSupportedInvoiceMimeType(suppliedMimeType, env.invoiceAllowText)) {
        throw httpError(400, "UNSUPPORTED_FILE_TYPE", "This document format is not supported.");
      }
      if (extensionMimeType !== suppliedMimeType) {
        throw httpError(
          400,
          "FILE_TYPE_MISMATCH",
          "The filename extension does not match the declared content type.",
        );
      }

      request.invoiceMimeType = extensionMimeType;
      const fields = validateUploadFields(request);
      authorizeInvoiceUploadFields(request.user, fields)
        .then(() => {
          request.invoiceFieldsAtFile = fieldsFingerprint(request.body);
          callback(null, true);
        })
        .catch(callback);
    } catch (error) {
      callback(error);
    }
  },
});

function mapUploadError(error, requestId) {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") {
      return httpError(413, "FILE_TOO_LARGE", "The uploaded file exceeds the configured size limit.");
    }
    if (error.code === "LIMIT_UNEXPECTED_FILE") {
      return httpError(400, "UNEXPECTED_FILE", "Upload exactly one file using the file field.");
    }
    return httpError(400, "INVALID_MULTIPART", "The multipart upload contains invalid fields.");
  }
  if (Number.isInteger(error?.statusCode)) {
    return error;
  }
  console.error(
    `[invoice-upload] Middleware failed request=${requestId || "unknown"} category=UPLOAD_STORAGE_ERROR.`,
  );
  return httpError(503, "UPLOAD_STORAGE_FAILED", "Invoice storage is temporarily unavailable.");
}

export function invoiceUpload(request, response, next) {
  upload.single("file")(request, response, (error) => {
    void (async () => {
      if (error) {
        const mappedError = mapUploadError(error, request.requestId);
        if (securityRejectionCodes.has(mappedError.code)) {
          await recordUploadRejection(request, mappedError.code);
        }
        if (request.file?.path) {
          await removeInvoiceFile(request.file.path, request.requestId);
        }
        next(mappedError);
        return;
      }

      if (
        request.file &&
        request.invoiceFieldsAtFile !== fieldsFingerprint(request.body)
      ) {
        const invalidOrder = httpError(
          400,
          "MULTIPART_FIELDS_AFTER_FILE",
          "Upload fields must precede the file part.",
        );
        await recordUploadRejection(request, invalidOrder.code);
        await removeInvoiceFile(request.file.path, request.requestId);
        next(invalidOrder);
        return;
      }
      next();
    })().catch(next);
  });
}
