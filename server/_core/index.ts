// Author: Grok
import "dotenv/config";
import { createServer } from "http";
import { serveStatic, setupVite } from "./vite";
import { markDeploymentDraining } from "../admin/deployment-readiness";
import { closeAdminPool } from "../db";
import { attachShutdown } from "./lifecycle";
import { createConfiguredApp } from "./app";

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

startServer().catch(error => {
  console.error("Circles admin startup failed", error);
  process.exit(1);
});
