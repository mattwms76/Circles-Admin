import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Verified 2026-11-11 against the official October security release.
// November's notice still names no new 22.x patch: recheck before release.
export const nodeSecurityFloor = "22.23.4";
export const baseImage =
  "node:22.23.4-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d";

export function satisfiesNodeSecurityFloor(version) {
  if (typeof version !== "string") return false;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  if (!parts.every(Number.isSafeInteger) || parts[0] !== 22) return false;
  const [, minor, patch] = nodeSecurityFloor.split(".").map(Number);
  return parts[1] > minor || (parts[1] === minor && parts[2] >= patch);
}

export function checkReleaseSecurity(
  root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  runtimeVersion = process.versions.node
) {
  const read = relativePath =>
    readFileSync(resolve(root, relativePath), "utf8");
  const failures = [];

  function expect(condition, message) {
    if (!condition) failures.push(message);
  }

  function expectIncludes(value, fragment, message) {
    expect(value.includes(fragment), message);
  }

  const packageJson = JSON.parse(read("package.json"));
  const dockerfile = read("Dockerfile");
  const dockerignore = read(".dockerignore");
  const workflow = read(".github/workflows/security.yml");
  const packageManager = packageJson.packageManager;
  const pnpmVersion = packageManager?.match(/^pnpm@(\d+\.\d+\.\d+)$/)?.[1];

  expect(
    satisfiesNodeSecurityFloor(runtimeVersion),
    `Release checks must run on the reviewed Node 22 line at ${nodeSecurityFloor} or later`
  );
  expect(
    packageJson.engines?.node === `>=${nodeSecurityFloor} <23`,
    "package.json engines.node must enforce the reviewed Node 22 security patch floor"
  );

  expect(
    Boolean(pnpmVersion),
    "package.json must pin packageManager to pnpm@<version>"
  );
  const fromLines = dockerfile
    .split("\n")
    .filter(line => line.trimStart().toLowerCase().startsWith("from "));
  expect(fromLines.length === 4, "Dockerfile must retain four explicit stages");
  for (const line of fromLines) {
    expect(
      line.startsWith(`FROM ${baseImage} AS `),
      "Every Dockerfile stage must use the same official digest-pinned Node base"
    );
  }
  expectIncludes(
    dockerfile,
    `corepack prepare pnpm@${pnpmVersion} --activate`,
    "Dockerfile must use the package.json-pinned pnpm version"
  );
  expectIncludes(
    dockerfile,
    `AS build\n\nWORKDIR /app\nRUN corepack enable && corepack prepare pnpm@${pnpmVersion} --activate`,
    "Docker build stage must activate the pinned pnpm toolchain before pnpm build"
  );
  expectIncludes(
    dockerfile,
    "CI=1 pnpm install --frozen-lockfile",
    "Dockerfile build dependencies must use frozen lockfile installation"
  );
  expectIncludes(
    dockerfile,
    "CI=1 pnpm install --frozen-lockfile --prod",
    "Dockerfile production dependencies must use frozen lockfile installation"
  );
  expectIncludes(
    dockerfile,
    "groupadd --gid 10001 circles",
    "Dockerfile must create the fixed non-root runtime group"
  );
  expectIncludes(
    dockerfile,
    "useradd --uid 10001 --gid circles",
    "Dockerfile must create the fixed non-root runtime user"
  );
  expectIncludes(
    dockerfile,
    "COPY --from=production-deps --chown=10001:10001 /app/node_modules ./node_modules",
    "Runtime production dependencies must be copied with non-root ownership"
  );
  expectIncludes(
    dockerfile,
    "COPY --from=build --chown=10001:10001 /app/dist ./dist",
    "Runtime dist artifacts must be copied with non-root ownership"
  );
  expectIncludes(
    dockerfile,
    "USER 10001:10001",
    "Runtime must select the non-root user"
  );
  expectIncludes(
    dockerfile,
    "ENV PORT=3000",
    "Runtime must retain port 3000 default"
  );
  expectIncludes(dockerfile, "EXPOSE 3000", "Runtime must expose port 3000");
  expectIncludes(
    dockerfile,
    "/api/health",
    "Runtime health check must use the unauthenticated health route"
  );
  expectIncludes(
    dockerfile,
    'CMD ["node", "dist/index.js"]',
    "Runtime command must preserve the production server entrypoint"
  );
  expect(
    !/(?:DATABASE_URL|POSTGRES(?:_|\b)|SUPABASE(?:_|\b))/.test(dockerfile),
    "Dockerfile must not consume database configuration during the image build"
  );
  expectIncludes(
    packageJson.scripts?.build ?? "",
    "dist/certificates",
    "Build contract must retain certificate copying into dist"
  );
  for (const ignoredPath of [
    "node_modules",
    "dist",
    ".git",
    ".env",
    ".env.*",
  ]) {
    expect(
      dockerignore.split("\n").includes(ignoredPath),
      `.dockerignore must exclude ${ignoredPath}`
    );
  }

  expect(
    /^  pull_request:\n    branches:\n      - main$/m.test(workflow),
    "Workflow pull requests must be limited to the main branch"
  );
  expect(
    /^  push:\n    branches:\n      - main\n    tags:\n      - "v\*-rc\.\*"$/m.test(
      workflow
    ),
    "Workflow pushes must be limited to main and v*-rc.* validation tags"
  );
  expect(
    !/^\s*(?:pull_request_target|release|workflow_run|schedule):/m.test(
      workflow
    ),
    "Workflow must not add privileged, chained, release, or scheduled triggers"
  );
  expect(
    /^permissions:\n  contents: read$/m.test(workflow),
    "Workflow must set repository-default permissions to contents: read"
  );
  expectIncludes(
    workflow,
    "workflow_dispatch:",
    "Workflow must support an explicit manual validation run"
  );
  expect(
    !/\b(?:secrets\.|id-token:\s*write|deploy(?:ment)?|publish)\b/i.test(
      workflow
    ),
    "Workflow must not reference secrets, OIDC write access, deployment, or publication"
  );
  for (const [action, sha] of [
    ["actions/checkout", "11bd71901bbe5b1630ceea73d27597364c9af683"],
    ["actions/setup-node", "49933ea5288caeca8642d1e84afbd3f7d6820020"],
    ["actions/upload-artifact", "ea165f8d65b6e75b540449e92b4886f43607fa02"],
  ]) {
    expectIncludes(
      workflow,
      `${action}@${sha}`,
      `Workflow must pin ${action} to its reviewed full commit SHA`
    );
  }
  for (const match of workflow.matchAll(
    /^\s*uses:\s*([^\s#]+)\s*(?:#.*)?$/gm
  )) {
    expect(
      /@[0-9a-f]{40}$/.test(match[1]),
      `Workflow action must be pinned to a 40-character commit SHA: ${match[1]}`
    );
  }
  const nodeVersion = workflow.match(
    /^\s*node-version:\s*(\d+)\.(\d+)\.(\d+)\s*$/m
  );
  expect(
    Boolean(nodeVersion) &&
      satisfiesNodeSecurityFloor(nodeVersion.slice(1).join(".")) &&
      nodeVersion.slice(1).join(".") === nodeSecurityFloor,
    `Workflow must pin Node.js ${nodeSecurityFloor}, matching the reviewed image patch`
  );
  expect(
    !/\bCOREPACK_INTEGRITY_KEYS\b/i.test(workflow),
    "Workflow must not bypass Corepack signature verification with COREPACK_INTEGRITY_KEYS"
  );
  expectIncludes(
    workflow,
    `corepack enable && corepack prepare pnpm@${pnpmVersion} --activate`,
    "Workflow must securely enable Corepack and activate the package.json-pinned pnpm version"
  );
  expectIncludes(
    workflow,
    "- name: Upload audit and OCI evidence\n        if: always()\n        continue-on-error: true",
    "Artifact retention may be non-blocking only after the required validation stages"
  );
  for (const command of [
    "pnpm install --frozen-lockfile",
    "pnpm check",
    "pnpm test",
    "pnpm format:check",
    "pnpm build",
    "pnpm audit --prod=false --json > pnpm-audit.json",
  ]) {
    expectIncludes(workflow, command, `Workflow must run ${command}`);
  }
  for (const fragment of [
    "docker buildx build",
    "--sbom=true",
    "--provenance=mode=max",
    "--output=type=oci,dest=circles-admin.oci.tar",
    "attestation-manifest",
    "spdx",
    "slsa.dev/provenance",
  ]) {
    expectIncludes(
      workflow,
      fragment,
      `Workflow must assert image ${fragment}`
    );
  }

  for (const fragment of [
    'createHash("sha256").update(raw).digest("hex") !== digest',
    "OCI descriptor content digest mismatch",
    "--network none --read-only --entrypoint node circles-admin:security",
    `= '${nodeSecurityFloor}'`,
    "--format '{{.Config.User}}')\" = '10001:10001'",
    "--entrypoint id circles-admin:security -u)\" = '10001'",
    "--network none --read-only --tmpfs /tmp",
    "- name: Clean up isolated image checks\n        if: always()",
    "docker rm --force circles-security-check",
    "docker buildx rm circles-security",
    "sourceSha: process.env.GITHUB_SHA",
    "security-runtime.json",
    "security-image.json",
  ]) {
    expectIncludes(
      workflow,
      fragment,
      `Workflow must retain security evidence gate ${fragment}`
    );
  }

  return failures;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const failures = checkReleaseSecurity();
  if (failures.length > 0) {
    console.error("Release security configuration check failed:");
    for (const failure of failures) console.error(`- ${failure}`);
    process.exitCode = 1;
  } else {
    console.log("Release security configuration check passed.");
  }
}
