// Author: Grok
/**
 * Test-only child fixture. No deployed configuration, provider, authentication or
 * database connection is used. The parent owns this process and its port (0).
 * Run through lifecycle-child-process.test.ts, never as an application server.
 */
import express from "express";
import { createServer, type ServerResponse } from "node:http";
import { attachShutdown } from "../server/_core/lifecycle";
import {
  createDeploymentReadinessProbe,
  markDeploymentDraining,
  registerDeploymentReadinessRoute,
} from "../server/admin/deployment-readiness";

type FixtureEvent =
  | { event: "started"; port: number }
  | { event: "held" | "draining" | "ready-request" | "released" }
  | { event: "pool-closed"; queries: number }
  | { event: "startup-rejected" | "fixture-failure" | "watchdog" };

function emit(event: FixtureEvent): Promise<void> {
  // Fixed enums/numbers only; never stringify errors, environment or requests.
  process.stdout.write(`CIRCLES-SHUTDOWN-FIXTURE ${JSON.stringify(event)}\n`);
  return new Promise(resolve => {
    if (!process.connected || !process.send) return resolve();
    process.send(event, () => resolve());
  });
}

const allowedEnvironment = new Set([
  "NODE_ENV",
  "PATH",
  "NODE_CHANNEL_FD",
  "NODE_CHANNEL_SERIALIZATION_MODE",
]);
if (
  process.argv.length !== 2 ||
  process.env.NODE_ENV !== "test" ||
  !process.send ||
  Object.keys(process.env).some(key => !allowedEnvironment.has(key))
) {
  await emit({ event: "startup-rejected" });
  process.exit(64);
}

const watchdog = setTimeout(() => {
  void emit({ event: "watchdog" }).then(() => process.exit(70));
}, 25_000);
watchdog.unref();
process.on("disconnect", () => process.exit(71));

let queries = 0;
let held: ServerResponse | undefined;
const app = express();
app.disable("x-powered-by");
app.get("/api/health", (_request, response) => response.json({ status: "ok" }));
app.use("/api/ready", (_request, _response, next) => {
  void emit({ event: "ready-request" });
  next();
});
registerDeploymentReadinessRoute(
  app,
  createDeploymentReadinessProbe({
    // These existing injection seams model connectivity only, not DB authority.
    configuration: () => ({ configured: true }),
    pool: () => ({
      query: async () => {
        queries += 1;
        return { rows: [{ ready: 1 }] };
      },
    }),
    cacheMs: 10_000,
  })
);
app.get("/fixture/hold", (_request, response) => {
  if (held) {
    response.status(409).end();
    return;
  }
  held = response;
  response.set("Cache-Control", "no-store").status(200).write("held:");
  void emit({ event: "held" });
});

process.on("message", message => {
  if (
    typeof message === "object" &&
    message !== null &&
    "action" in message &&
    message.action === "release" &&
    Object.keys(message).length === 1 &&
    held
  ) {
    held.end("released");
    void emit({ event: "released" });
  }
});

const server = createServer(app);
server.once("error", () => {
  void emit({ event: "fixture-failure" }).then(() => process.exit(72));
});
server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  if (!address || typeof address === "string") {
    void emit({ event: "fixture-failure" }).then(() => process.exit(72));
    return;
  }
  attachShutdown(process, {
    server,
    closePool: () => emit({ event: "pool-closed", queries }),
    onDrain: () => {
      markDeploymentDraining();
      // Send only after this synchronous signal handler has called server.close.
      setImmediate(() => {
        void emit({ event: "draining" });
      });
    },
    // Deliberately use the unchanged production ten-second default and real exit.
  });
  void emit({ event: "started", port: address.port });
});
