import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { serveStatic, setupVite } from "./vite";
import { registerAdminRoutes } from "../admin/routes";
import { registerRequestBodyMiddleware } from "./request-body";
import {
  createDeploymentReadinessProbe,
  markDeploymentDraining,
  registerDeploymentReadinessRoute,
} from "../admin/deployment-readiness";
import { closeAdminPool, getAdminPool } from "../db";
import { getAdminConfigurationStatus } from "../admin/config";
import { createAuthAdmissionGate } from "./rate-limit";
import { createHttpSecurityHeaders } from "./http-security";
import { attachShutdown } from "./lifecycle";
import {
  StartupConfigurationError,
  startupFailureMessage,
} from "./startup-error";
import { ENV } from "./env";
import { isSessionSecretStrong } from "./runtime-mode";
import { assertTrustedProxyConfiguration } from "./client-address";

/** Refuse to start with a configured but weak session-signing secret. */
function assertSessionSecretStrength(): void {
  if (ENV.cookieSecret && !isSessionSecretStrong(ENV.cookieSecret)) {
    throw new StartupConfigurationError(
      "Session signing secret is shorter than 32 bytes"
    );
  }
}

async function startServer() {
  assertSessionSecretStrength();
  assertTrustedProxyConfiguration();
  const app = express();
  const server = createServer(app);
  app.disable("x-powered-by");
  app.use(createHttpSecurityHeaders());
  const authAdmission = createAuthAdmissionGate();
  // Mount before body parsing and route-level validation so malformed or
  // cross-origin requests cannot force unbounded concurrent auth work.
  app.use("/api/admin/supabase/session", authAdmission.middleware);
  app.use("/api/oauth/callback", authAdmission.middleware);
  registerRequestBodyMiddleware(app);
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  app.get("/api/health", (_req, res) =>
    res.json({ status: "ok", service: "circles-admin" })
  );
  registerDeploymentReadinessRoute(
    app,
    createDeploymentReadinessProbe({
      configuration: getAdminConfigurationStatus,
      pool: getAdminPool,
      emit: event => {
        if (event.result !== "ready")
          console.warn("Circles admin readiness:", JSON.stringify(event));
      },
    })
  );
  app.get("/api/platform/config.js", (_req, res) => {
    res
      .set("Cache-Control", "no-store")
      .type("application/javascript")
      .send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  registerAdminRoutes(app);
  app.use("/api", (_req, res) =>
    res.status(404).json({ error: "API endpoint not found" })
  );
  if (ENV.isDevelopment) await setupVite(app, server);
  else serveStatic(app);
  const port = Number(ENV.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid PORT");
  server.on("error", error => {
    console.error("Server failed:", error.message);
    process.exit(1);
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(`Server listening on port ${port}`);
    attachShutdown(process, {
      server,
      closePool: closeAdminPool,
      onDrain: markDeploymentDraining,
    });
  });
}

startServer().catch(error => {
  console.error(startupFailureMessage(error));
  process.exit(1);
});
