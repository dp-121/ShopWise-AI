import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import app from "./app.js";
import { env } from "./config/env.js";
import {
  connectDatabase,
  disconnectDatabase,
} from "./config/database.js";

function listen(server, port) {
  return new Promise((resolveListen, rejectListen) => {
    function onError(error) {
      server.off("listening", onListening);
      rejectListen(error);
    }

    function onListening() {
      server.off("error", onError);
      resolveListen();
    }

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port);
  });
}

function closeServer(server) {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) {
        rejectClose(error);
      } else {
        resolveClose();
      }
    });
  });
}

export async function startServer({
  application = app,
  port = env.port,
  nodeEnv = env.nodeEnv,
  database = {
    connect: connectDatabase,
    disconnect: disconnectDatabase,
  },
  logger = console,
} = {}) {
  const server = createServer(application);

  await listen(server, port);
  logger.info(`[api] Listening on port ${server.address().port} (${nodeEnv}).`);

  let databaseConnected = false;
  try {
    databaseConnected = await database.connect();
  } catch (error) {
    await closeServer(server);
    throw error;
  }

  let shutdownPromise;
  async function shutdown(signal = "shutdown") {
    if (!shutdownPromise) {
      shutdownPromise = (async () => {
        logger.info(`[api] Received ${signal}; shutting down.`);
        await closeServer(server);

        if (databaseConnected) {
          await database.disconnect();
        }

        logger.info("[api] Shutdown complete.");
      })();
    }

    return shutdownPromise;
  }

  return { server, shutdown };
}

function isMainModule() {
  return Boolean(
    process.argv[1] &&
      import.meta.url === pathToFileURL(resolve(process.argv[1])).href,
  );
}

if (isMainModule()) {
  let shutdownStarted = false;
  let pendingSignal;
  let activeShutdown;

  function handleSignal(signal) {
    if (shutdownStarted) {
      return;
    }

    shutdownStarted = true;
    pendingSignal = signal;
    activeShutdown?.(pendingSignal);
  }

  process.on("SIGINT", () => handleSignal("SIGINT"));
  process.on("SIGTERM", () => handleSignal("SIGTERM"));

  startServer()
    .then(({ shutdown }) => {
      activeShutdown = (signal) => {
        void shutdown(signal).catch((error) => {
          console.error(
            `[api] Shutdown failed (${error.name || "Error"}).`,
          );
          process.exitCode = 1;
        });
      };

      if (shutdownStarted) {
        activeShutdown(pendingSignal);
      }
    })
    .catch((error) => {
      if (error.code === "EADDRINUSE") {
        console.error(
          `[api] EADDRINUSE: Port ${env.port} is already in use. Another process owns it; stop that process yourself before starting ShopWise AI.`,
        );
      } else {
        console.error(
          `[api] Server startup failed (${error.name || "Error"}).`,
        );
      }
      process.exitCode = 1;
    });
}
