import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const registry = "https://registry-1.docker.io/v2/library/node";
const accept = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

export function verifyContentDigest(raw, expected) {
  const actual = `sha256:${createHash("sha256").update(raw).digest("hex")}`;
  if (!/^sha256:[a-f0-9]{64}$/.test(expected) || actual !== expected) {
    throw new Error("Registry content digest mismatch");
  }
  return actual;
}

export function nodeVersionFromConfig(config, platform) {
  if (
    config.os !== platform.os ||
    config.architecture !== platform.architecture ||
    (config.variant && config.variant !== platform.variant)
  ) {
    throw new Error("Registry config platform does not match its descriptor");
  }
  const versions = (config.config?.Env ?? []).filter(value =>
    value.startsWith("NODE_VERSION=")
  );
  if (
    versions.length !== 1 ||
    !/^NODE_VERSION=\d+\.\d+\.\d+$/.test(versions[0])
  ) {
    throw new Error(
      "Registry config must contain exactly one explicit Node version"
    );
  }
  return versions[0].slice("NODE_VERSION=".length);
}

// Public library/node pull metadata only. No account login, image layers,
// Docker daemon, execution, credentials from the environment, or mutations.
export async function inspectNodeBase({ reference, expectedVersion, output }) {
  if (
    !/^(?:sha256:[a-f0-9]{64}|\d+\.\d+\.\d+-bookworm-slim)$/.test(reference)
  ) {
    throw new Error(
      "Reference must be an exact bookworm-slim version or SHA256 digest"
    );
  }
  if (expectedVersion && !/^\d+\.\d+\.\d+$/.test(expectedVersion)) {
    throw new Error("Expected version must be an explicit stable Node version");
  }
  mkdirSync(output, { recursive: true });
  async function get(url, headers = {}) {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok)
      throw new Error(
        `Public registry request failed: HTTP ${response.status}`
      );
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 2 * 1024 * 1024)
      throw new Error("Registry metadata exceeds bound");
    return { response, bytes };
  }
  const authentication = await get(
    "https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/node:pull"
  );
  const token = JSON.parse(authentication.bytes).token;
  if (typeof token !== "string" || !token)
    throw new Error("Anonymous pull token unavailable");
  const headers = { Authorization: `Bearer ${token}`, Accept: accept };
  async function metadata(kind, ref, expectedDigest, expectedSize) {
    const { response, bytes } = await get(
      `${registry}/${kind}/${ref}`,
      headers
    );
    const digest =
      expectedDigest ?? response.headers.get("docker-content-digest");
    verifyContentDigest(bytes, digest);
    const returned = response.headers.get("docker-content-digest");
    if (returned && returned !== digest)
      throw new Error("Registry digest header mismatch");
    if (expectedSize !== undefined && bytes.length !== expectedSize) {
      throw new Error("Registry descriptor size mismatch");
    }
    writeFileSync(resolve(output, `${digest.slice(7)}.json`), bytes);
    return { digest, document: JSON.parse(bytes) };
  }
  const index = await metadata(
    "manifests",
    reference,
    reference.startsWith("sha256:") ? reference : undefined
  );
  const platforms = (index.document.manifests ?? []).filter(
    item => item.platform?.os === "linux"
  );
  if (platforms.length === 0 || platforms.length > 8)
    throw new Error("Unexpected Linux platform count");
  if (!platforms.some(item => item.platform.architecture === "amd64")) {
    throw new Error("Node base lacks Linux amd64 for hosted CI");
  }
  const evidence = [];
  for (const item of platforms) {
    const manifest = await metadata(
      "manifests",
      item.digest,
      item.digest,
      item.size
    );
    const descriptor = manifest.document.config;
    const config = await metadata(
      "blobs",
      descriptor.digest,
      descriptor.digest,
      descriptor.size
    );
    const nodeVersion = nodeVersionFromConfig(config.document, item.platform);
    if (expectedVersion && nodeVersion !== expectedVersion) {
      throw new Error(
        "Registry Node version does not match the expected patch"
      );
    }
    evidence.push({
      platform: item.platform,
      manifestDigest: manifest.digest,
      configDigest: config.digest,
      nodeVersion,
      created: config.document.created,
    });
  }
  const summary = {
    observedAt: new Date().toISOString(),
    source: registry,
    reference,
    indexDigest: index.digest,
    expectedVersion: expectedVersion ?? null,
    platforms: evidence,
    proof:
      "Digest-verified registry metadata only; no image execution or OS vulnerability scan",
  };
  writeFileSync(
    resolve(output, "summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`
  );
  return summary;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const args = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (
      !["--reference", "--expected-version", "--output"].includes(args[i]) ||
      !args[i + 1]
    ) {
      throw new Error(
        "Usage: inspect-node-base.mjs --reference <tag|digest> --output <dir> [--expected-version <version>]"
      );
    }
    options[args[i]] = args[i + 1];
  }
  try {
    if (!options["--reference"] || !options["--output"])
      throw new Error("Reference and output are required");
    console.log(
      JSON.stringify(
        await inspectNodeBase({
          reference: options["--reference"],
          expectedVersion: options["--expected-version"],
          output: options["--output"],
        }),
        null,
        2
      )
    );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Registry inspection failed"
    );
    process.exitCode = 1;
  }
}
