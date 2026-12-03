export function errorHandler(error, request, response, next) {
  if (response.headersSent) {
    next(error);
    return;
  }

  const isDuplicateKey = error.code === 11000;
  const isValidationError = error.name === "ValidationError";
  const isCastError = error.name === "CastError";
  const statusCode =
    Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode <= 599
      ? error.statusCode
      : Number.isInteger(error.status) && error.status >= 400 && error.status <= 599
        ? error.status
        : isDuplicateKey
          ? 409
          : isValidationError || isCastError
            ? 400
            : 500;
  const isServerError = statusCode >= 500;

  if (isServerError) {
    console.error(
      `[api] request=${request.requestId} status=${statusCode} error=${error.name || "Error"}`,
    );
  }

  let code = isServerError ? "INTERNAL_SERVER_ERROR" : "REQUEST_ERROR";
  let message = isServerError
    ? "An unexpected server error occurred."
    : "The request could not be processed.";

  let details = Array.isArray(error.details) ? error.details : [];

  if (statusCode === 503 && error.code === "INVENTORY_COMPENSATION_FAILED") {
    code = error.code;
    message = error.publicMessage;
  } else if (statusCode === 503 && /^UPLOAD_/.test(error.code || "")) {
    code = error.code;
    message = error.publicMessage || "Invoice storage is temporarily unavailable.";
  } else if (statusCode === 503 && /^REFUND_/.test(error.code || "")) {
    code = error.code;
    message = error.publicMessage || "The refund operation could not be completed safely.";
  } else if (
    statusCode === 503 &&
    /^(AI_|PROVIDER_)/.test(error.code || "")
  ) {
    code = error.code;
    message = error.publicMessage || "The AI service is temporarily unavailable.";
  } else if (error.type === "entity.parse.failed") {
    code = "INVALID_JSON";
    message = "The request body must contain valid JSON.";
  } else if (error.type === "entity.too.large") {
    code = "REQUEST_TOO_LARGE";
    message = "The request body exceeds the allowed size.";
  } else if (isDuplicateKey) {
    code = "DUPLICATE_RESOURCE";
    message = "A resource with one of these unique values already exists.";
  } else if (isValidationError || isCastError) {
    code = isCastError ? "INVALID_IDENTIFIER" : "VALIDATION_ERROR";
    message = "The request contains invalid data.";
    details = isValidationError
      ? Object.keys(error.errors).map((field) => ({
          field,
          message: "The value is invalid.",
        }))
      : [];
  } else if (!isServerError) {
    code = error.code || code;
    message = error.publicMessage || message;
  }

  response.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      details,
    },
    requestId: request.requestId,
  });
}
