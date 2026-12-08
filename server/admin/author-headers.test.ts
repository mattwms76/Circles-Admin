// Author: Grok
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..", "..");

// Byte-pinned installers, fixtures, patches and generated files keep their
// exact contents. Every other tracked document and source file names Grok.
const SOURCE = /\.(ts|tsx|mjs|py|sh|css|md|sql|yml|yaml|html)$|^Dockerfile$/;

function keepsPinnedBytes(path: string): boolean {
  return (
    path.startsWith("patches/") ||
    path.startsWith("fixtures/") ||
    (path.startsWith("integration/") && path.endsWith(".sql")) ||
    path === "pnpm-lock.yaml" ||
    basename(path).includes(".generated.") ||
    /\.d\.m?ts$/.test(path)
  );
}

function creditsGrok(line: string): boolean {
  return /Author:\*{0,2}\s+Grok/.test(line);
}

describe("author attribution", () => {
  it("names Grok near the top of every hand-written source file", () => {
    const tracked = execFileSync("git", ["ls-files"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean)
      .filter(path => SOURCE.test(path) && !keepsPinnedBytes(path));
    expect(tracked.length).toBeGreaterThan(400);
    const missing = tracked.filter(
      path =>
        !readFileSync(resolve(root, path), "utf8")
          .split("\n", 8)
          .some(creditsGrok)
    );
    expect(missing).toEqual([]);
  });

  it("credits Grok in package metadata and the README", () => {
    expect(
      JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"))
    ).toMatchObject({
      author: "Grok",
    });
    expect(readFileSync(resolve(root, "README.md"), "utf8")).toContain(
      "**Author:** Grok."
    );
  });
});
