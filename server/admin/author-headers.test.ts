import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..", "..");

// Byte-pinned evidence, third-party skill scripts and generated files keep
// their exact contents. Authorship of everything else is git history,
// package.json and the README, not a header stamped on each file.
const EXCLUDED = /^(skills|patches|integration|fixtures|drizzle)\//;
const SOURCE = /\.(ts|tsx|mjs|py|sh|css|sql|md)$|^Dockerfile$/;
const STALE_AUTHOR_HEADER =
  /^(?:\/\/|#|--)\s*Author:\s*Grok\s*$|^\/\*\s*Author:\s*Grok\s*\*\/$|^<!--\s*Author:\s*Grok\s*-->$/;

describe("author attribution", () => {
  it("does not stamp Author: Grok on hand-written files", () => {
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
    const stale = tracked.filter(path =>
      readFileSync(resolve(root, path), "utf8")
        .split("\n")
        .some(line => STALE_AUTHOR_HEADER.test(line.trim()))
    );
    expect(stale).toEqual([]);
  });

  it("names Matthew Williams in package metadata and credits the tools that show up in history", () => {
    expect(
      JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"))
    ).toMatchObject({
      author: "Matthew Williams",
    });
    const readme = readFileSync(resolve(root, "README.md"), "utf8");
    expect(readme).not.toContain("**Author:** Grok.");
    for (const credit of [
      "Matthew Williams",
      "Grok Build",
      "Cursor Agent",
      "Perplexity",
      "Manus",
    ]) {
      expect(readme).toContain(credit);
    }
  });
});
