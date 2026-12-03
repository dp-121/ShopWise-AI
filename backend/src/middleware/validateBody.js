import { httpError } from "../utils/httpError.js";

export function validateBody(schema) {
  return function validateRequestBody(request, _response, next) {
    const result = schema.safeParse(request.body);

    if (!result.success) {
      next(
        httpError(
          400,
          "VALIDATION_ERROR",
          "The request contains invalid fields.",
          result.error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })),
        ),
      );
      return;
    }

    request.body = result.data;
    next();
  };
}
