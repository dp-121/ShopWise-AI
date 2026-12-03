import { randomUUID } from "node:crypto";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { aiGateway } from "../src/services/ai/aiGateway.service.js";

const request = {
  requestId: randomUUID(),
  user: null,
  ip: "",
  get: () => "",
};

let connected = false;

try {
  connected = await connectDatabase();
  if (!connected) {
    console.info(
      "[ai-smoke] Real provider call: NOT PERFORMED (MongoDB is not connected).",
    );
    process.exitCode = 2;
  } else {
    const result = await aiGateway.runSmokeTest({
      input: "ShopWise AI provider connectivity test. Return the required status JSON.",
      request,
    });
    console.info(
      `[ai-smoke] Real provider call: SUCCEEDED (workflow=${result.workflowId}, status=${result.status}).`,
    );
  }
} catch (error) {
  if (
    [
      "AI_ROUTE_NOT_CONFIGURED",
      "AI_ROUTE_CONFIGURATION_INVALID",
      "AI_BUDGET_NOT_CONFIGURED",
      "AI_BUDGET_CONFIGURATION_INVALID",
      "AI_BUDGET_EXCEEDED",
      "PROVIDER_CREDENTIAL_MISSING",
    ].includes(error.code)
  ) {
    console.info(
      `[ai-smoke] Real provider call: NOT PERFORMED (${error.code}).`,
    );
    process.exitCode = 2;
  } else {
    console.error(
      `[ai-smoke] Real provider call: FAILED (${error.code || error.name || "Error"}).`,
    );
    process.exitCode = 1;
  }
} finally {
  if (connected) {
    try {
      await disconnectDatabase();
    } catch (error) {
      console.error(
        `[ai-smoke] MongoDB shutdown failed (${error.name || "Error"}).`,
      );
      process.exitCode = 1;
    }
  }
}
