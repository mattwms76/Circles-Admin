import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";
export default mergeConfig(
  base,
  defineConfig({
    cacheDir: ".auth-vite-cache",
    test: { cache: false, maxWorkers: 2 },
  })
);
