import { httpError } from "../utils/httpError.js";

export function validateParams(schema) {
  return function validateRequestParams(request, _response, next) {
    const result = schema.safeParse(request.params);

    if (!result.success) {
      next(
        httpError(
          400,
          "VALIDATION_ERROR",
          "The route contains invalid parameters.",
          result.error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })),
        ),
      );
      return;
    }

    request.validatedParams = result.data;
    next();
  };
}
