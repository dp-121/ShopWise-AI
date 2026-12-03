export function notFound(request, _response, next) {
  const error = new Error(`Route ${request.method} ${request.path} was not found.`);
  error.statusCode = 404;
  error.code = "NOT_FOUND";
  error.publicMessage = "The requested API route was not found.";
  next(error);
}
