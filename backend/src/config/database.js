import mongoose from "mongoose";
import { env } from "./env.js";

const connectionStates = new Map([
  [0, "disconnected"],
  [1, "connected"],
  [2, "connecting"],
  [3, "disconnecting"],
]);

const connection = mongoose.connection;

connection.on("connected", () => {
  console.info("[mongodb] Connected.");
});

connection.on("disconnected", () => {
  console.warn("[mongodb] Disconnected.");
});

connection.on("error", (error) => {
  console.error(
    `[mongodb] Connection error (${error.name || "Error"}); connection details are omitted.`,
  );
});

export function getDatabaseStatus() {
  const readyState = connection.readyState;

  return {
    connected: readyState === 1,
    state: connectionStates.get(readyState) || "unknown",
  };
}

export async function connectDatabase() {
  if (!env.mongodbUri) {
    console.warn(
      "[mongodb] MONGODB_URI is not configured; API will remain live but not ready.",
    );
    return false;
  }

  try {
    await mongoose.connect(env.mongodbUri, {
      serverSelectionTimeoutMS: 5000,
    });
    return true;
  } catch (error) {
    console.error(
      `[mongodb] Initial connection failed (${error.name || "Error"}); API will remain live but not ready.`,
    );
    return false;
  }
}

export async function disconnectDatabase() {
  if (connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
