import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = relativePath => readFileSync(resolve(root, relativePath), "utf8");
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
const baseImage =
  "node:22-bookworm-slim@sha256:de170b39439eb0e5a3444ad7d60b015614a381e10fecae2e30ec9e735122f38d";

expect(
  Boolean(pnpmVersion),
  "package.json must pin packageManager to pnpm@<version>"
);

// One toolchain pin, many files: a dependency update that moves only some of
// them breaks every nested `pnpm` call under corepack, so drift fails here.
expect(
  packageJson.devDependencies?.pnpm === pnpmVersion,
  `package.json devDependencies.pnpm must equal the packageManager pin (${pnpmVersion})`
);
const lockfile = read("pnpm-lock.yaml");
expectIncludes(
  lockfile,
  `packageManagerDependencies:\n      pnpm:\n        specifier: ${pnpmVersion}\n        version: ${pnpmVersion}\n`,
  `pnpm-lock.yaml must record pnpm ${pnpmVersion} as the package manager`
);
expectIncludes(
  read("README.md"),
  `pinned pnpm ${pnpmVersion}`,
  `README.md must state the pinned pnpm ${pnpmVersion}`
);
for (const [name, text] of [
  ["Dockerfile", dockerfile],
  ["Workflow", workflow],
]) {
  for (const [, version] of text.matchAll(/corepack prepare pnpm@(\S+)/g))
    expect(
      version === pnpmVersion,
      `${name} corepack prepare pnpm@${version} must match the packageManager pin (${pnpmVersion})`
    );
}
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
for (const ignoredPath of ["node_modules", "dist", ".git", ".env", ".env.*"]) {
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
  !/^\s*(?:pull_request_target|release|workflow_run|schedule):/m.test(workflow),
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
  ["actions/checkout", "3d3c42e5aac5ba805825da76410c181273ba90b1"],
  ["actions/setup-node", "8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce"],
  ["actions/upload-artifact", "cf430e030ddbb5b0abf93d22962f4752f3646cd9"],
]) {
  expectIncludes(
    workflow,
    `${action}@${sha}`,
    `Workflow must pin ${action} to its reviewed full commit SHA`
  );
}
for (const match of workflow.matchAll(/^\s*uses:\s*([^\s#]+)\s*(?:#.*)?$/gm)) {
  expect(
    /@[0-9a-f]{40}$/.test(match[1]),
    `Workflow action must be pinned to a 40-character commit SHA: ${match[1]}`
  );
}
const nodeVersions = [
  ...workflow.matchAll(/^\s*node-version:\s*(\d+)\.(\d+)\.(\d+)\s*$/gm),
];
expect(
  nodeVersions.length >= 2,
  "Workflow must pin Node.js on every job that installs dependencies"
);
for (const nodeVersion of nodeVersions) {
  const major = Number(nodeVersion[1]);
  const minor = Number(nodeVersion[2]);
  const patch = Number(nodeVersion[3]);
  const newEnough =
    major > 22 ||
    (major === 22 && (minor > 23 || (minor === 23 && patch >= 4)));
  expect(
    newEnough,
    "Workflow must use Node.js 22.23.4 or later, matching the container image. Node 22.14.0 ships Corepack 0.31, which looks for bin/pnpm.cjs and cannot launch pnpm 12"
  );
}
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
  "pnpm check:all",
  "pnpm test:all",
  "pnpm check:db",
  "pnpm test:db:safety",
  "scripts/install-postgres17-ci.sh",
  "scripts/rehearse-removal-hold.py",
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
  expectIncludes(workflow, fragment, `Workflow must assert image ${fragment}`);
}

if (failures.length > 0) {
  console.error("Release security configuration check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log("Release security configuration check passed.");
}
