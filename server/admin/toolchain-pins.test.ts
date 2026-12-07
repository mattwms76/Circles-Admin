// Author: Grok
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repo = resolve(import.meta.dirname, "..", "..");
const FILES = [
  "scripts/check-release-security.mjs",
  "package.json",
  "Dockerfile",
  ".dockerignore",
  ".github/workflows/security.yml",
  "pnpm-lock.yaml",
  "README.md",
];

let sandbox = "";

beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "toolchain-pins-"));
  for (const file of FILES) {
    mkdirSync(dirname(join(sandbox, file)), { recursive: true });
    copyFileSync(join(repo, file), join(sandbox, file));
  }
});

afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

function run() {
  const result = spawnSync(
    process.execPath,
    [join(sandbox, "scripts/check-release-security.mjs")],
    { encoding: "utf8" }
  );
  return { status: result.status, output: result.stdout + result.stderr };
}

function edit(file: string, change: (text: string) => string) {
  const path = join(sandbox, file);
  const before = readFileSync(path, "utf8");
  const after = change(before);
  expect(after).not.toBe(before);
  writeFileSync(path, after);
}

const pnpm = () =>
  /"packageManager": "pnpm@(\d+\.\d+\.\d+)"/.exec(
    readFileSync(join(repo, "package.json"), "utf8")
  )![1]!;

describe("toolchain pin consistency", () => {
  it("passes for the repository as committed", () => {
    expect(run()).toMatchObject({ status: 0 });
  });

  it.each([
    [
      "the pnpm dev dependency",
      () =>
        edit("package.json", t =>
          t.replace(`"pnpm": "${pnpm()}"`, `"pnpm": "0.0.1"`)
        ),
      /devDependencies\.pnpm must equal/,
    ],
    [
      "the lockfile",
      () =>
        edit("pnpm-lock.yaml", t =>
          t.replace(`specifier: ${pnpm()}`, "specifier: 0.0.1")
        ),
      /pnpm-lock\.yaml must record pnpm/,
    ],
    [
      "the README",
      () =>
        edit("README.md", t =>
          t.replace(`pinned pnpm ${pnpm()}`, "pinned pnpm 0.0.1")
        ),
      /README\.md must state the pinned pnpm/,
    ],
    [
      "the Dockerfile",
      () => edit("Dockerfile", t => t.replace(`pnpm@${pnpm()}`, "pnpm@0.0.1")),
      /Dockerfile|corepack prepare/,
    ],
    [
      "the workflow",
      () =>
        edit(".github/workflows/security.yml", t =>
          t.replace(`pnpm@${pnpm()}`, "pnpm@0.0.1")
        ),
      /Workflow|corepack prepare/,
    ],
  ])("fails when %s drifts from packageManager", (_name, drift, message) => {
    drift();
    const result = run();
    expect(result.status).toBe(1);
    expect(result.output).toMatch(message);
  });
});
