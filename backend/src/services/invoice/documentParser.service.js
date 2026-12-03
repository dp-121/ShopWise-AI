import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { TextDecoder } from "node:util";
import { PDFParse } from "pdf-parse";
import { env } from "../../config/env.js";
import { httpError } from "../../utils/httpError.js";

const signatureLength = 1024;
const textDecoder = new TextDecoder("utf-8", { fatal: true });

function isPdfSignature(buffer) {
  return buffer.subarray(0, signatureLength).includes(Buffer.from("%PDF-"));
}

function detectImageMimeType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) ||
    buffer.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a])) ||
    buffer.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2b, 0x00])) ||
    buffer.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2b]))
  ) {
    return "image/tiff";
  }
  return null;
}

async function readSignature(filePath) {
  const file = await open(filePath, "r");
  try {
    const buffer = Buffer.alloc(signatureLength);
    const { bytesRead } = await file.read(buffer, 0, signatureLength, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

async function calculateSha256(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

function normalizeText(text) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function validateTextBytes(filePath) {
  const bytes = await readFile(filePath);
  let text;
  try {
    text = textDecoder.decode(bytes);
  } catch {
    throw httpError(400, "INVALID_FILE_CONTENT", "The uploaded text file is not valid UTF-8.");
  }
  if (text.includes("\u0000")) {
    throw httpError(400, "INVALID_FILE_CONTENT", "The uploaded text file contains invalid content.");
  }
}

export async function verifyAndHashInvoiceFile(file, expectedMimeType) {
  if (!file || file.size < 1) {
    throw httpError(400, "EMPTY_FILE", "The uploaded file is empty.");
  }

  const signature = await readSignature(file.path);
  let detectedMimeType = null;

  if (isPdfSignature(signature)) {
    detectedMimeType = "application/pdf";
  } else {
    detectedMimeType = detectImageMimeType(signature);
  }

  if (expectedMimeType.startsWith("text/")) {
    if (!env.invoiceAllowText) {
      throw httpError(400, "UNSUPPORTED_FILE_TYPE", "This document format is not enabled.");
    }
    await validateTextBytes(file.path);
    detectedMimeType = expectedMimeType;
  }

  if (!detectedMimeType || detectedMimeType !== expectedMimeType) {
    throw httpError(400, "FILE_SIGNATURE_MISMATCH", "The file content does not match its declared type.");
  }

  return {
    mimeType: detectedMimeType,
    sourceSha256: await calculateSha256(file.path),
  };
}

async function readPdfText(filePath, requestId) {
  const parser = new PDFParse({ data: await readFile(filePath) });
  try {
    const result = await parser.getText({
      first: env.invoiceMaxPdfPages,
      pageJoiner: "\n",
    });
    const normalized = normalizeText(result.text);
    const boundedText = normalized.slice(0, env.invoiceMaxExtractedTextLength);
    const pageCount = Number.isSafeInteger(result.total) ? result.total : null;
    return {
      text: boundedText,
      metadata: {
        status: boundedText ? "TEXT_EXTRACTED" : "NO_TEXT",
        pageCount,
        extractedCharacterCount: boundedText.length,
        textTruncated:
          normalized.length > env.invoiceMaxExtractedTextLength ||
          (pageCount !== null && pageCount > env.invoiceMaxPdfPages),
        ocrStatus: boundedText ? "NOT_REQUIRED" : "REQUIRED_NOT_IMPLEMENTED",
      },
    };
  } catch {
    console.error(`[invoice-parser] Parse failed request=${requestId || "unknown"} category=PDF_PARSE_FAILED.`);
    return {
      text: "",
      metadata: {
        status: "PARSING_FAILED",
        pageCount: null,
        extractedCharacterCount: 0,
        textTruncated: false,
        ocrStatus: "NOT_EVALUATED",
      },
    };
  } finally {
    try {
      await parser.destroy();
    } catch {
      console.error(`[invoice-parser] Cleanup failed request=${requestId || "unknown"} category=PDF_CLEANUP_FAILED.`);
    }
  }
}

async function readText(filePath) {
  const bytes = await readFile(filePath);
  const decoded = textDecoder.decode(bytes).replace(/^\uFEFF/, "");
  const normalized = normalizeText(decoded);
  const boundedText = normalized.slice(0, env.invoiceMaxExtractedTextLength);
  return {
    text: boundedText,
    metadata: {
      status: boundedText ? "TEXT_EXTRACTED" : "NO_TEXT",
      pageCount: null,
      extractedCharacterCount: boundedText.length,
      textTruncated: normalized.length > env.invoiceMaxExtractedTextLength,
      ocrStatus: "NOT_REQUIRED",
    },
  };
}

export async function parseInvoiceDocument(filePath, mimeType, requestId) {
  if (mimeType.startsWith("image/")) {
    return {
      status: "NOT_APPLICABLE",
      pageCount: null,
      extractedCharacterCount: 0,
      textTruncated: false,
      ocrStatus: "PENDING_NOT_IMPLEMENTED",
    };
  }
  if (mimeType === "application/pdf") {
    return (await readPdfText(filePath, requestId)).metadata;
  }
  if (mimeType.startsWith("text/") && env.invoiceAllowText) {
    return (await readText(filePath)).metadata;
  }
  throw httpError(400, "UNSUPPORTED_FILE_TYPE", "This document format is not enabled.");
}

export async function extractInvoiceDocumentText(filePath, mimeType, requestId) {
  if (mimeType === "application/pdf") {
    return readPdfText(filePath, requestId);
  }
  if (mimeType.startsWith("text/") && env.invoiceAllowText) {
    return readText(filePath);
  }
  if (mimeType.startsWith("image/")) {
    return {
      text: "",
      metadata: {
        status: "NOT_APPLICABLE",
        pageCount: null,
        extractedCharacterCount: 0,
        textTruncated: false,
        ocrStatus: "PENDING_NOT_IMPLEMENTED",
      },
    };
  }
  throw httpError(400, "UNSUPPORTED_FILE_TYPE", "This document format is not enabled.");
}
