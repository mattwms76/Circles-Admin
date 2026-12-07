// Author: Grok
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..", "..");

describe("toast styling under the strict style-src policy", () => {
  it("ships sonner's stylesheet as a file instead of relying on runtime style injection", () => {
    const entry = readFileSync(resolve(root, "client/src/main.tsx"), "utf8");
    expect(entry).toContain('import "sonner/dist/styles.css";');
    const css = readFileSync(
      createRequire(import.meta.url).resolve("sonner/dist/styles.css"),
      "utf8"
    );
    expect(css).toContain("[data-sonner-toaster]");
  });

  it("keeps the response policy free of unsafe-inline style elements", () => {
    const source = readFileSync(
      resolve(root, "server/_core/http-security.ts"),
      "utf8"
    );
    expect(source).not.toMatch(/"style-src\s[^"]*'unsafe-inline'/);
  });
});
