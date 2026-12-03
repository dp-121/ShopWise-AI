import bcrypt from "bcrypt";
import { env } from "../src/config/env.js";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import User from "../src/models/User.js";

async function createPrivilegedUser() {
  const name = process.env.BOOTSTRAP_NAME?.trim();
  const email = process.env.BOOTSTRAP_EMAIL?.trim().toLowerCase();
  const password = process.env.BOOTSTRAP_PASSWORD || "";
  const role = process.env.BOOTSTRAP_ROLE?.trim().toUpperCase();

  if (!name || name.length < 2 || name.length > 100) {
    throw new Error("BOOTSTRAP_NAME must contain between 2 and 100 characters.");
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error("BOOTSTRAP_EMAIL must be a valid email address.");
  }
  if (
    password.length < 12 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new Error("BOOTSTRAP_PASSWORD must contain 12 to 72 UTF-8 bytes.");
  }
  if (!["ADMIN", "SUPPORT_AGENT"].includes(role)) {
    throw new Error("BOOTSTRAP_ROLE must be ADMIN or SUPPORT_AGENT.");
  }

  const connected = await connectDatabase();

  if (!connected) {
    throw new Error("MongoDB is unavailable; the privileged account was not created.");
  }

  await User.init();

  if (await User.exists({ email })) {
    throw new Error("An account with this email already exists.");
  }

  const passwordHash = await bcrypt.hash(password, env.bcryptSaltRounds);
  const user = await User.create({ name, email, passwordHash, role });
  console.info(`[bootstrap] Created ${role} account ${user.email}.`);
}

try {
  await createPrivilegedUser();
} catch (error) {
  console.error(`[bootstrap] ${error.message}`);
  process.exitCode = 1;
} finally {
  try {
    await disconnectDatabase();
  } catch (error) {
    console.error(`[mongodb] Bootstrap cleanup failed (${error.name || "Error"}).`);
    process.exitCode = 1;
  }
}
