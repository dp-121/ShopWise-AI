import { httpError } from "../utils/httpError.js";

export function validateQuery(schema) {
  return function validateRequestQuery(request, _response, next) {
    const result = schema.safeParse(request.query);

    if (!result.success) {
      next(
        httpError(
          400,
          "VALIDATION_ERROR",
          "The query contains invalid fields.",
          result.error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })),
        ),
      );
      return;
    }

    request.validatedQuery = result.data;
    next();
  };
}
