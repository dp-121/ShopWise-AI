import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

const tokenOptions = {
  algorithm: "HS256",
  issuer: "shopwise-ai-api",
  audience: "shopwise-ai-client",
};

export function createAccessToken(userId) {
  return jwt.sign({ sub: userId }, env.jwtSecret, {
    ...tokenOptions,
    expiresIn: env.jwtExpiresIn,
  });
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.jwtSecret, {
    algorithms: [tokenOptions.algorithm],
    issuer: tokenOptions.issuer,
    audience: tokenOptions.audience,
  });
}
