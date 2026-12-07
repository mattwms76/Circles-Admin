// Author: Grok
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { build, createServer } from "vite";

const projectRoot = path.resolve(import.meta.dirname, "../..");
const configFile = path.join(projectRoot, "vite.config.ts");
const collectorScript = path.join(
  projectRoot,
  "client",
  "public",
  "admin-assets",
  "debug-collector.js"
);

describe("Vite debug collector removal", () => {
  it("does not register or emit the removed collector while retaining platform config", async () => {
    await expect(access(collectorScript)).rejects.toThrow();

    const configSource = await readFile(configFile, "utf8");
    expect(configSource).not.toContain("admin-debug-collector");
    expect(configSource).not.toContain("debug-collector.js");
    expect(configSource).not.toContain('"/admin-assets/logs"');
    expect(configSource).toContain("vitePluginPublicPlatformConfig()");
    expect(configSource).toContain("jsxLocPlugin()");
    expect(configSource).toContain("host: true");

    const server = await createServer({
      configFile,
      logLevel: "silent",
      server: { middlewareMode: true },
    });
    try {
      const transformed = await server.transformIndexHtml(
        "/",
        '<!doctype html><html><head></head><body><div id="root"></div></body></html>'
      );
      expect(transformed).not.toContain("debug-collector.js");
      expect(transformed).not.toContain("/admin-assets/logs");
      expect(server.config.plugins.map(plugin => plugin.name)).toContain(
        "circles-admin-public-platform-config"
      );
    } finally {
      await server.close();
    }

    const outputDir = await mkdtemp(
      path.join(os.tmpdir(), "circles-vite-no-collector-")
    );
    try {
      await build({
        configFile,
        logLevel: "silent",
        mode: "production",
        build: { outDir: outputDir, emptyOutDir: true },
      });
      const outputIndex = await readFile(
        path.join(outputDir, "index.html"),
        "utf8"
      );
      expect(outputIndex).not.toContain("debug-collector.js");
      await expect(
        access(path.join(outputDir, "admin-assets", "debug-collector.js"))
      ).rejects.toThrow();
      await expect(
        access(path.join(outputDir, "api", "platform", "config.js"))
      ).resolves.toBeUndefined();
    } finally {
      await rm(outputDir, { force: true, recursive: true });
    }
  }, 30_000);
});
