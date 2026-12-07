// Author: Grok
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client/src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
  test: {
    environment: "node",
    include: ["server/admin/approved-products-http.acceptance.ts"],
    testTimeout: 180_000,
    hookTimeout: 30_000,
    maxWorkers: 1,
  },
});
