import { getDatabaseStatus } from "../config/database.js";

export function getHealth(_request, response) {
  response.status(200).json({
    success: true,
    data: {
      status: "ok",
      database: getDatabaseStatus(),
    },
  });
}

export function getReadiness(_request, response) {
  const database = getDatabaseStatus();

  if (!database.connected) {
    response.status(503).json({
      success: false,
      data: {
        status: "not_ready",
        database,
      },
      error: {
        code: "DATABASE_NOT_READY",
        message: "The database connection is unavailable.",
      },
    });
    return;
  }

  response.status(200).json({
    success: true,
    data: {
      status: "ready",
      database,
    },
  });
}
