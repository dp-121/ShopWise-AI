import { extname } from "node:path";

const extensionMimeTypes = Object.freeze({
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".txt": "text/plain",
  ".csv": "text/csv",
});

const mimeExtensions = Object.freeze({
  "application/pdf": ".pdf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/tiff": ".tif",
  "text/plain": ".txt",
  "text/csv": ".csv",
});

export function getInvoiceExtension(fileName) {
  return extname(fileName).toLowerCase();
}

export function getMimeTypeForExtension(extension, allowText) {
  const mimeType = extensionMimeTypes[extension];
  if (!mimeType || (!allowText && mimeType.startsWith("text/"))) {
    return null;
  }
  return mimeType;
}

export function getStorageExtension(mimeType) {
  return mimeExtensions[mimeType] || null;
}

export function isSupportedInvoiceMimeType(mimeType, allowText) {
  return Boolean(mimeType && mimeExtensions[mimeType] && (allowText || !mimeType.startsWith("text/")));
}
