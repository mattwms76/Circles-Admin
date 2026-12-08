import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vitest/config";

const templateRoot = path.resolve(import.meta.dirname);

const alias = {
  "@": path.resolve(templateRoot, "client", "src"),
  "@shared": path.resolve(templateRoot, "shared"),
};

export default defineConfig({
  root: templateRoot,
  resolve: { alias },
  test: {
    projects: [
      {
        plugins: [react()],
        resolve: { alias },
        test: {
          name: "server",
          environment: "node",
          include: ["server/**/*.test.ts", "server/**/*.spec.ts"],
          setupFiles: [path.resolve(templateRoot, "server", "test-setup.ts")],
        },
      },
      {
        // Client components and pages: rendered in jsdom so behaviour, not
        // source text, is what the test asserts.
        plugins: [react()],
        resolve: { alias },
        test: {
          name: "client",
          environment: "jsdom",
          include: ["client/**/*.test.ts", "client/**/*.test.tsx"],
          setupFiles: [path.resolve(templateRoot, "client", "test-setup.ts")],
        },
      },
    ],
  },
});
