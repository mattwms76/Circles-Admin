import "dotenv/config";
import express, { type Express } from "express";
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

export type ConfigureAppOptions = {
  authAdmissionGate?: ReturnType<typeof createAuthAdmissionGate>;
};

/**
 * Creates and configures the Express app with all middleware and routes.
 * Exported for testing to verify actual route registration and admission controls.
 */
export function createConfiguredApp(
  options: ConfigureAppOptions = {}
): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(createHttpSecurityHeaders());
  const authAdmission = options.authAdmissionGate ?? createAuthAdmissionGate();
  // Mount before body parsing and route-level validation so malformed or
  // cross-origin requests cannot force unbounded concurrent auth work.
  app.use("/api/admin/supabase/session", authAdmission.middleware);
  app.use("/api/oauth/callback", authAdmission.middleware);
  app.use("/api/auth/session", authAdmission.middleware);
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
  return app;
}

async function startServer() {
  const app = createConfiguredApp();
  const server = createServer(app);
  if (process.env.NODE_ENV === "development") await setupVite(app, server);
  else serveStatic(app);
  const port = Number(process.env.PORT || "3000");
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

startServer().catch(() => {
  console.error("Circles admin startup failed");
  process.exit(1);
});
