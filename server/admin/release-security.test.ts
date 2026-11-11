import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const policy = pathToFileURL(
  resolve(root, "scripts/check-release-security.mjs")
).href;
const inspector = pathToFileURL(
  resolve(root, "scripts/inspect-node-base.mjs")
).href;
const temporaryRoots: string[] = [];

function evaluate(module: string, expression: string): unknown {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import * as subject from ${JSON.stringify(module)};
     try { console.log(JSON.stringify(await (${expression}))); }
     catch (error) { console.log(JSON.stringify({ error: error.message })); }`,
    ],
    {
      encoding: "utf8",
      timeout: 5000,
      env: { PATH: process.env.PATH ?? "" },
    }
  );
  expect(result.error).toBeUndefined();
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout);
}

function fixtureRoot(): string {
  const directory = mkdtempSync(resolve(tmpdir(), "circles-release-policy-"));
  temporaryRoots.push(directory);
  for (const file of [
    "package.json",
    "Dockerfile",
    ".dockerignore",
    ".github/workflows/security.yml",
  ]) {
    mkdirSync(dirname(resolve(directory, file)), { recursive: true });
    copyFileSync(resolve(root, file), resolve(directory, file));
  }
  return directory;
}

function failures(directory: string, version = "22.23.4"): string[] {
  return evaluate(
    policy,
    `subject.checkReleaseSecurity(${JSON.stringify(directory)}, ${JSON.stringify(version)})`
  ) as string[];
}

function replace(
  directory: string,
  file: string,
  before: string,
  after: string
) {
  const path = resolve(directory, file);
  const source = readFileSync(path, "utf8");
  expect(source).toContain(before);
  writeFileSync(path, source.replace(before, after));
}

afterEach(() => {
  for (const directory of temporaryRoots.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("reviewed Node 22 security floor", () => {
  it.each([
    ["22.23.4", true],
    ["v22.23.4", true],
    ["22.23.5", true],
    ["22.24.0", true],
    ["22.14.0", false],
    ["22.23.3", false],
    ["22.22.99", false],
    ["20.99.99", false],
    ["23.0.0", false],
    ["24.0.0", false],
    ["26.0.0", false],
    ["22.23.4-rc.1", false],
    ["22.23.4+metadata", false],
    ["22.x", false],
    ["022.23.4", false],
    ["22.23.4\n", false],
    ["22.9007199254740992.0", false],
    [null, false],
  ])(
    "evaluates %s without assuming a later major is secure",
    (version, accepted) => {
      expect(
        evaluate(
          policy,
          `subject.satisfiesNodeSecurityFloor(${JSON.stringify(version)})`
        )
      ).toBe(accepted);
    }
  );

  it("accepts the actual source policy and declared exact image patch", () => {
    expect(failures(fixtureRoot())).toEqual([]);
  });

  it("rejects the old actual checker runtime even with a secure workflow", () => {
    expect(failures(fixtureRoot(), "22.14.0")).toContain(
      "Release checks must run on the reviewed Node 22 line at 22.23.4 or later"
    );
  });

  it("rejects missing package engine floor", () => {
    const directory = fixtureRoot();
    const path = resolve(directory, "package.json");
    const manifest = JSON.parse(readFileSync(path, "utf8"));
    delete manifest.engines;
    writeFileSync(path, `${JSON.stringify(manifest)}\n`);
    expect(failures(directory)).toContain(
      "package.json engines.node must enforce the reviewed Node 22 security patch floor"
    );
  });

  it("rejects a mismatched immutable image in even one stage", () => {
    const directory = fixtureRoot();
    replace(
      directory,
      "Dockerfile",
      "node:22.23.4-bookworm-slim@sha256:",
      "node:22-bookworm-slim@sha256:"
    );
    expect(failures(directory)).toContain(
      "Every Dockerfile stage must use the same official digest-pinned Node base"
    );
  });

  it.each(["22.14.0", "22.23.3", "22.23.5", "24.0.0"])(
    "rejects CI patch drift to %s",
    version => {
      const directory = fixtureRoot();
      replace(
        directory,
        ".github/workflows/security.yml",
        "node-version: 22.23.4",
        `node-version: ${version}`
      );
      expect(failures(directory)).toContain(
        "Workflow must pin Node.js 22.23.4, matching the reviewed image patch"
      );
    }
  );

  it.each([
    ["--sbom=true", "--sbom=false"],
    ["--provenance=mode=max", "--provenance=false"],
    ["OCI descriptor content digest mismatch", "digest verification removed"],
    ["--network none --read-only --tmpfs /tmp", "--tmpfs /tmp"],
    [
      "--network none --read-only --entrypoint node circles-admin:security",
      "--entrypoint node circles-admin:security",
    ],
    ["docker rm --force circles-security-check", "echo cleanup skipped"],
    ["docker buildx rm circles-security", "echo cleanup skipped"],
    ["sourceSha: process.env.GITHUB_SHA", "sourceSha: 'unknown'"],
    ["USER 10001:10001", "USER root"],
    ["contents: read", "contents: write"],
    ['- "v*-rc.*"', '- "v*"'],
  ])("keeps the existing evidence gate %s fail-closed", (before, after) => {
    const directory = fixtureRoot();
    const file = before.startsWith("USER ")
      ? "Dockerfile"
      : ".github/workflows/security.yml";
    replace(directory, file, before, after);
    expect(failures(directory).length).toBeGreaterThan(0);
  });
});

describe("fixture-free official registry metadata inspector", () => {
  it("checks exact raw SHA256 bytes and rejects changed content", () => {
    const bytes = '{"schemaVersion":2}';
    const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    expect(
      evaluate(
        inspector,
        `subject.verifyContentDigest(Buffer.from(${JSON.stringify(bytes)}), ${JSON.stringify(digest)})`
      )
    ).toBe(digest);
    expect(
      evaluate(
        inspector,
        `subject.verifyContentDigest(Buffer.from('changed'), ${JSON.stringify(digest)})`
      )
    ).toEqual({ error: "Registry content digest mismatch" });
  });

  it("extracts only one stable patch and confirms descriptor platform", () => {
    expect(
      evaluate(
        inspector,
        `subject.nodeVersionFromConfig({os:'linux', architecture:'amd64', config:{Env:['NODE_VERSION=22.23.4']}}, {os:'linux', architecture:'amd64'})`
      )
    ).toBe("22.23.4");
  });

  it.each([
    [
      {
        os: "linux",
        architecture: "arm64",
        config: { Env: ["NODE_VERSION=22.23.4"] },
      },
      "Registry config platform does not match its descriptor",
    ],
    [
      { os: "linux", architecture: "amd64", config: { Env: [] } },
      "Registry config must contain exactly one explicit Node version",
    ],
    [
      {
        os: "linux",
        architecture: "amd64",
        config: { Env: ["NODE_VERSION=22.23.4", "NODE_VERSION=22.14.0"] },
      },
      "Registry config must contain exactly one explicit Node version",
    ],
    [
      {
        os: "linux",
        architecture: "amd64",
        config: { Env: ["NODE_VERSION=22.23.4-rc.1"] },
      },
      "Registry config must contain exactly one explicit Node version",
    ],
  ])("rejects inconsistent config metadata %#", (config, message) => {
    expect(
      evaluate(
        inspector,
        `subject.nodeVersionFromConfig(${JSON.stringify(config)}, {os:'linux', architecture:'amd64'})`
      )
    ).toEqual({ error: message });
  });

  it("rejects moving tags before any network call or output write", () => {
    expect(
      evaluate(
        inspector,
        "subject.inspectNodeBase({reference:'22-bookworm-slim', output:'/nonexistent'})"
      )
    ).toEqual({
      error:
        "Reference must be an exact bookworm-slim version or SHA256 digest",
    });
  });
});
