// Author: Grok
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..", "..");

// Byte-pinned evidence, third-party skill scripts and generated files keep
// their exact contents; everything else hand-written names its author.
const EXCLUDED = /^(skills|patches|integration|fixtures|drizzle)\//;
const SOURCE = /\.(ts|tsx|mjs|py|sh|css)$|^Dockerfile$/;

describe("author attribution", () => {
  it("names Grok near the top of every hand-written source file", () => {
    const tracked = execFileSync("git", ["ls-files"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean)
      .filter(
        path =>
          (SOURCE.test(path) || path === ".github/workflows/security.yml") &&
          !EXCLUDED.test(path) &&
          !basename(path).includes(".generated.") &&
          !/\.d\.m?ts$/.test(path)
      );
    expect(tracked.length).toBeGreaterThan(300);
    const missing = tracked.filter(
      path =>
        !readFileSync(resolve(root, path), "utf8")
          .split("\n", 8)
          .some(line => line.includes("Author: Grok"))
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
