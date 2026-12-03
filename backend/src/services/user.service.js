import User from "../models/User.js";
import { httpError } from "../utils/httpError.js";

export function toUserDto(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isActive: user.isActive,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
  };
}

export async function listCustomers(query) {
  const filter = { role: "CUSTOMER" };
  if (query.isActive !== undefined) {
    filter.isActive = query.isActive;
  }

  const skip = (query.page - 1) * query.limit;
  const [users, total] = await Promise.all([
    User.find(filter)
      .select("name email phone role isActive lastLoginAt createdAt")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  return {
    items: users.map(toUserDto),
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      pages: Math.ceil(total / query.limit),
    },
  };
}

export async function getUserProfile(id, requester) {
  if (
    requester.role !== "ADMIN" &&
    id.toString() !== requester._id.toString()
  ) {
    throw httpError(404, "USER_NOT_FOUND", "The requested user was not found.");
  }

  const filter = requester.role === "ADMIN" ? { _id: id } : { _id: requester._id };
  const user = await User.findOne(filter)
    .select("name email phone role isActive lastLoginAt createdAt")
    .lean();

  if (!user) {
    throw httpError(404, "USER_NOT_FOUND", "The requested user was not found.");
  }

  return toUserDto(user);
}
