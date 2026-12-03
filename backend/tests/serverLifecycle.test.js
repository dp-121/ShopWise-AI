import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

process.env.NODE_ENV = "test";
process.env.JWT_SECRET ||= "shopwise-server-lifecycle-test-secret-0123456789";
const { startServer } = await import("../src/server.js");

const backendRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const rootPackagePath = join(backendRoot, "..", "package.json");
const backendPackagePath = join(backendRoot, "package.json");
const silentLogger = { info() {} };
const runningServers = new Set();

afterEach(async () => {
  await Promise.all([...runningServers].map((server) => new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  })));
  runningServers.clear();
});

test("backend startup binds before connecting and shuts down idempotently", async () => {
  let connectCalls = 0;
  let disconnectCalls = 0;
  const lifecycle = await startServer({
    port: 0,
    nodeEnv: "test",
    logger: silentLogger,
    database: {
      async connect() {
        connectCalls += 1;
        return true;
      },
      async disconnect() {
        disconnectCalls += 1;
      },
    },
  });
  runningServers.add(lifecycle.server);

  assert.equal(lifecycle.server.listening, true);
  assert.equal(connectCalls, 1);

  const baseUrl = `http://127.0.0.1:${lifecycle.server.address().port}/api/v1`;
  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).data.status, "ok");

  const readiness = await fetch(`${baseUrl}/ready`);
  assert.equal(readiness.status, 503);
  assert.equal((await readiness.json()).error.code, "DATABASE_NOT_READY");

  await Promise.all([
    lifecycle.shutdown("test"),
    lifecycle.shutdown("test-repeat"),
  ]);
  assert.equal(lifecycle.server.listening, false);
  assert.equal(disconnectCalls, 1);
  runningServers.delete(lifecycle.server);
});

test("port conflict leaves the existing server operational and skips database startup", async () => {
  let firstServerDisconnects = 0;
  const first = await startServer({
    port: 0,
    nodeEnv: "test",
    application(_request, response) {
      response.end("first-instance");
    },
    logger: silentLogger,
    database: {
      async connect() {
        return true;
      },
      async disconnect() {
        firstServerDisconnects += 1;
      },
    },
  });
  runningServers.add(first.server);

  const port = first.server.address().port;
  let duplicateConnects = 0;
  let duplicateDisconnects = 0;
  await assert.rejects(
    startServer({
      port,
      nodeEnv: "test",
      logger: silentLogger,
      database: {
        async connect() {
          duplicateConnects += 1;
          return true;
        },
        async disconnect() {
          duplicateDisconnects += 1;
        },
      },
    }),
    (error) => error.code === "EADDRINUSE",
  );
  assert.equal(duplicateConnects, 0);
  assert.equal(duplicateDisconnects, 0);

  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: backendRoot,
    env: {
      ...process.env,
      PORT: String(port),
      MONGODB_URI: "mongodb://127.0.0.1:1/startup_lifecycle_test",
    },
    windowsHide: true,
  });

  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });

  const exit = await Promise.race([
    once(child, "exit").then(([code, signal]) => ({ code, signal })),
    new Promise((_, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error("Duplicate backend process did not exit after EADDRINUSE."));
      }, 8000);
      timer.unref();
      child.once("exit", () => clearTimeout(timer));
    }),
  ]);

  assert.equal(exit.code, 1);
  assert.match(stderr, new RegExp(`EADDRINUSE: Port ${port} is already in use`));
  assert.doesNotMatch(stdout + stderr, /\[api\] Listening on port/);
  assert.doesNotMatch(stdout + stderr, /Initial connection failed|\[mongodb\] Connected/);

  const response = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "first-instance");

  await Promise.all([first.shutdown("test"), first.shutdown("test-repeat")]);
  assert.equal(firstServerDisconnects, 1);
  runningServers.delete(first.server);
});

test("development scripts start one backend and avoid a persistent watch supervisor", async () => {
  const [rootPackageText, backendPackageText] = await Promise.all([
    readFile(rootPackagePath, "utf8"),
    readFile(backendPackagePath, "utf8"),
  ]);
  const rootScripts = JSON.parse(rootPackageText).scripts;
  const backendScripts = JSON.parse(backendPackageText).scripts;

  assert.equal(backendScripts.dev, "node src/server.js");
  assert.equal(backendScripts.start, "node src/server.js");
  assert.equal((rootScripts.dev.match(/--workspace=backend/g) || []).length, 1);
  assert.equal((rootScripts.dev.match(/--workspace=frontend/g) || []).length, 1);
  assert.match(rootScripts["dev:backend"], /--workspace=backend/);
  assert.match(rootScripts["dev:frontend"], /--workspace=frontend/);
  assert.match(rootScripts["start:backend"], /--workspace=backend/);
});
