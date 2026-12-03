export function httpError(statusCode, code, publicMessage, details = []) {
  const error = new Error(publicMessage);
  error.statusCode = statusCode;
  error.code = code;
  error.publicMessage = publicMessage;
  error.details = details;
  return error;
}
