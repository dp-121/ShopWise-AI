import { randomUUID } from "node:crypto";
import { mkdir, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import { env } from "../../config/env.js";
import { getStorageExtension } from "./fileTypes.js";

export function createInvoiceStorageKey(mimeType) {
  const extension = getStorageExtension(mimeType);
  if (!extension) {
    throw new Error("Cannot create storage key for an unsupported MIME type.");
  }
  return `${randomUUID()}${extension}`;
}

export function getInvoiceStoragePath(storageKey) {
  if (
    typeof storageKey !== "string" ||
    storageKey !== basename(storageKey) ||
    !/^[a-f0-9-]{36}\.(pdf|png|jpg|tif|txt|csv)$/i.test(storageKey)
  ) {
    throw new TypeError("Invalid invoice storage key.");
  }
  return join(env.invoiceUploadDir, storageKey);
}

export function ensureInvoiceStorageDirectory(callback) {
  mkdir(env.invoiceUploadDir, { recursive: true, mode: 0o700 })
    .then(() => callback(null, env.invoiceUploadDir))
    .catch(() => callback(new Error("Invoice storage is unavailable.")));
}

export async function removeInvoiceFile(filePath, requestId) {
  try {
    await unlink(filePath);
  } catch (error) {
    if (error.code === "ENOENT") {
      return;
    }
    console.error(
      `[invoice] File cleanup failed request=${requestId || "unknown"} category=FILE_DELETE_FAILED.`,
    );
    const cleanupError = new Error("Invoice file cleanup failed.");
    cleanupError.statusCode = 503;
    cleanupError.code = "UPLOAD_CLEANUP_FAILED";
    cleanupError.publicMessage =
      "Invoice storage cleanup could not be completed safely.";
    throw cleanupError;
  }
}
