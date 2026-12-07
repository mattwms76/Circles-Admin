// Author: Grok
import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
// The CLI is plain Node and is imported without invoking its executable entrypoint.
import {
  formatterArguments,
  repositoryFiles,
} from "../../scripts/format-source.mjs";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "circles-format-test-"));
  roots.push(root);
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  return root;
}

describe("source cleanup tooling", () => {
  it("selects tracked and non-ignored new files without duplicated entries", () => {
    const root = fixture();
    writeFileSync(path.join(root, "tracked.ts"), "export const a = 1;\n");
    execFileSync("git", ["add", "tracked.ts"], { cwd: root });
    writeFileSync(path.join(root, "new.ts"), "export const b = 2;\n");
    expect(repositoryFiles(root)).toEqual(["new.ts", "tracked.ts"]);
  });

  it("omits deleted tracked files and ignored generated output", () => {
    const root = fixture();
    writeFileSync(path.join(root, ".gitignore"), "generated.js\n");
    writeFileSync(path.join(root, "old.ts"), "export {};\n");
    execFileSync("git", ["add", "old.ts"], { cwd: root });
    rmSync(path.join(root, "old.ts"));
    writeFileSync(path.join(root, "generated.js"), "generated\n");
    expect(repositoryFiles(root)).toEqual([".gitignore"]);
  });

  it("does not follow symlinks outside the repository", () => {
    const root = fixture();
    symlinkSync(
      path.join(os.tmpdir(), "outside-format-target.ts"),
      path.join(root, "link.ts")
    );
    expect(repositoryFiles(root)).toEqual([]);

    const outside = fixture();
    writeFileSync(
      path.join(outside, "kept.ts"),
      "export const protectedFile = 1;\n"
    );
    mkdirSync(path.join(root, "source"));
    writeFileSync(path.join(root, "source", "kept.ts"), "export {};\n");
    execFileSync("git", ["add", "source/kept.ts"], { cwd: root });
    rmSync(path.join(root, "source"), { recursive: true });
    symlinkSync(outside, path.join(root, "source"), "dir");
    expect(repositoryFiles(root)).toEqual([]);
  });

  it("does not pass environment files to the formatter even if tracked", () => {
    const root = fixture();
    writeFileSync(path.join(root, ".env"), "TEST_ONLY=not-a-secret\n");
    execFileSync("git", ["add", ".env"], { cwd: root });
    expect(repositoryFiles(root)).toEqual([]);
  });

  it("passes file arguments literally without shell expansion", () => {
    expect(formatterArguments("--check", ["a b.ts", "--plugin.ts"])).toEqual([
      "--check",
      "--ignore-unknown",
      "--",
      "a b.ts",
      "--plugin.ts",
    ]);
  });

  it("rejects modes outside the two explicit formatting actions", () => {
    expect(() => formatterArguments("--plugin=anything", [])).toThrow("Usage:");
  });

  it("protects captured schema and approved SQL from automatic formatting", () => {
    const ignore = readFileSync(
      new URL("../../.prettierignore", import.meta.url),
      "utf8"
    );
    expect(ignore).toContain("*.sql");
    expect(ignore).toContain("docs/supabase-schema-snapshot.json");
    expect(ignore).toContain("shared/app-capabilities.generated.json");
  });
});
