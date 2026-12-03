import mongoose from "mongoose";
import { verifyAccessToken } from "../utils/jwt.js";
import { httpError } from "../utils/httpError.js";
import User from "../models/User.js";

export async function authenticate(request, _response, next) {
  const authorization = request.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+([^\s]+)$/i);

  if (!match) {
    next(httpError(401, "AUTHENTICATION_REQUIRED", "Authentication is required."));
    return;
  }

  let claims;

  try {
    claims = verifyAccessToken(match[1]);
  } catch (error) {
    const expired = error.name === "TokenExpiredError";
    next(
      httpError(
        401,
        expired ? "TOKEN_EXPIRED" : "INVALID_TOKEN",
        expired ? "Your session has expired. Please sign in again." : "The access token is invalid.",
      ),
    );
    return;
  }

  if (typeof claims.sub !== "string" || !mongoose.isValidObjectId(claims.sub)) {
    next(httpError(401, "INVALID_TOKEN", "The access token is invalid."));
    return;
  }

  const user = await User.findById(claims.sub);

  if (!user || !user.isActive) {
    next(httpError(401, "INVALID_SESSION", "The account is unavailable or the session is no longer valid."));
    return;
  }

  request.user = user;
  next();
}
