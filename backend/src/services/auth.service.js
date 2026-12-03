import bcrypt from "bcrypt";
import User from "../models/User.js";
import { env } from "../config/env.js";
import { httpError } from "../utils/httpError.js";
import { createAccessToken } from "../utils/jwt.js";

const dummyPasswordHash = bcrypt.hash("nonexistent-account-password", env.bcryptSaltRounds);

export function toSafeUser(user) {
  return {
    id: user.id || user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
}

function isDuplicateEmailError(error) {
  return error?.code === 11000 && (error.keyPattern?.email || error.keyValue?.email);
}

function accountConflict() {
  return httpError(409, "EMAIL_ALREADY_REGISTERED", "An account with this email already exists.");
}

export async function registerCustomer({ name, email, password, phone }) {
  const passwordHash = await bcrypt.hash(password, env.bcryptSaltRounds);

  try {
    const user = await User.create({
      name,
      email,
      passwordHash,
      phone,
      role: "CUSTOMER",
    });

    return {
      user: toSafeUser(user),
      token: createAccessToken(user.id),
    };
  } catch (error) {
    if (isDuplicateEmailError(error)) {
      throw accountConflict();
    }
    throw error;
  }
}

export async function loginUser({ email, password }) {
  const user = await User.findOne({ email }).select("+passwordHash");
  const passwordMatches = user
    ? await bcrypt.compare(password, user.passwordHash)
    : await bcrypt.compare(password, await dummyPasswordHash);

  if (!user || !user.isActive || !passwordMatches) {
    throw httpError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
  }

  user.lastLoginAt = new Date();
  await user.save();

  return {
    user: toSafeUser(user),
    token: createAccessToken(user.id),
  };
}
