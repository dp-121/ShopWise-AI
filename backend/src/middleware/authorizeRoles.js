import { httpError } from "../utils/httpError.js";

export function authorizeRoles(...allowedRoles) {
  return function authorizeRequestRole(request, _response, next) {
    if (!request.user) {
      next(httpError(401, "AUTHENTICATION_REQUIRED", "Authentication is required."));
      return;
    }

    if (!allowedRoles.includes(request.user.role)) {
      next(httpError(403, "FORBIDDEN", "You are not authorized to perform this action."));
      return;
    }

    next();
  };
}
