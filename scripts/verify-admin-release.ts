#!/usr/bin/env -S tsx
/** One-shot acceptance reads. No service, SQL, provider, auth issuance or native actions. */
import {
  constants,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
  readSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { MOBILE_SCHEMA } from "../shared/mobile-schema.generated";

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
export const REQUEST_TIMEOUT_MS = 2_000;
export const RESPONSE_LIMIT_BYTES = 64 * 1024;
const FILE_LIMIT_BYTES = 32 * 1024;
const LOOPBACK = new Set(["http://127.0.0.1:3000", "http://[::1]:3000"]);
const ROLES = new Set(["owner", "admin", "moderator", "analyst"]);
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type JsonObject = Record<string, unknown>;
export type ReadInventory = {
  version: number;
  routes: { path: string; mode: string }[];
  nativeFunctions: {
    name: string;
    argtypes: string;
    runtimeCallable: boolean;
  }[];
};
export type Options = {
  approvalFile?: string;
  target?: string;
  authFile?: string;
  sessionOnly?: boolean;
};
type Approval = {
  origin: string;
  sessionOnlyApproved: boolean;
  allowOperatorActivityTouch: boolean;
  expected?: Auth["expected"];
};
type Auth = {
  bearerToken: string;
  expected: {
    operatorId: string;
    openId: string;
    sourceUserId: number;
    role: string;
  };
};
export type Check = {
  endpoint: string;
  phase: string;
  httpStatus: number | null;
  accepted: boolean;
  errorCategory: string | null;
  readiness?: boolean;
  nativeCapabilityReady?: boolean;
  roleCheck?: boolean;
  identityCheck?: boolean;
};
export type Receipt = {
  version: 1;
  targetBound: boolean;
  errorCategory: string | null;
  checks: Check[];
  outcomes: {
    sourceCode: { inventoryMatches: boolean; errorCategory: string };
    liveness: boolean | null;
    connectivity: boolean | null;
    authDenial: boolean | null;
    schema: boolean | null;
    nativeCapabilityMetadata: boolean | null;
    actualAccount: {
      nominatedSessionVerified: boolean | null;
      roleCheck: boolean | null;
      identityCheck: boolean | null;
      errorCategory: string;
    };
    provider: { verified: null; errorCategory: string };
    mfa: { verified: null; errorCategory: string };
    runtime: {
      httpVerified: boolean | null;
      exactSourceVerified: null;
      errorCategory: string;
    };
    oci: { verified: null; errorCategory: string };
    nativeAction: { verified: null; errorCategory: string };
  };
  availableReadsPassed: boolean;
  releaseAcceptanceComplete: false;
};
export type Dependencies = {
  loadApproval?: (file: string) => unknown;
  loadAuth?: (file: string) => unknown;
  fetchImpl?: typeof fetch;
  inventory?: () => boolean;
};
function record(value: unknown): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function keys(value: JsonObject, allowed: string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}
function fail(category: string): never {
  throw new Error(category);
}

/** O_NOFOLLOW plus fstat/read on the same fd; protected inputs are never executed or logged. */
export function loadProtectedJson(filename: string): unknown {
  let fd: number | undefined;
  try {
    if (!path.isAbsolute(filename)) fail("protected_file_invalid");
    fd = openSync(
      filename,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > FILE_LIMIT_BYTES
    )
      fail("protected_file_invalid");
    // Read a fixed-size buffer, including one overflow byte, even if the file grows.
    const buffer = Buffer.alloc(FILE_LIMIT_BYTES + 1);
    const text = readFileBounded(fd, buffer);
    return JSON.parse(text);
  } catch {
    return fail("protected_file_invalid");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function readFileBounded(fd: number, buffer: Buffer): string {
  let used = 0;
  while (used < buffer.length) {
    const count = readSync(fd, buffer, used, buffer.length - used, null);
    if (!count) break;
    used += count;
  }
  if (used > FILE_LIMIT_BYTES) fail("protected_file_invalid");
  return buffer.subarray(0, used).toString("utf8");
}
export function canonicalOrigin(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    value !== value.trim() ||
    /[\u0000-\u0020\u007f\\]/.test(value)
  )
    return null;
  try {
    const url = new URL(value);
    if (
      url.origin !== value ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      return null;
    if (LOOPBACK.has(value)) return value;
    if (
      url.protocol !== "https:" ||
      url.port ||
      url.hostname.endsWith(".") ||
      url.hostname === "localhost" ||
      /^[\d.]+$/.test(url.hostname) ||
      url.hostname.includes(":")
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
function approvalContext(raw: unknown, target?: string): Approval {
  if (
    !record(raw) ||
    !keys(raw, [
      "version",
      "origin",
      "sessionOnlyApproved",
      "allowOperatorActivityTouch",
      "expected",
    ]) ||
    raw.version !== 1
  )
    fail("approval_context_invalid");
  const origin = canonicalOrigin(raw.origin);
  if (!origin || (target !== undefined && canonicalOrigin(target) !== origin))
    fail("target_not_approved");
  if (
    (raw.sessionOnlyApproved !== undefined &&
      typeof raw.sessionOnlyApproved !== "boolean") ||
    (raw.allowOperatorActivityTouch !== undefined &&
      typeof raw.allowOperatorActivityTouch !== "boolean")
  )
    fail("approval_context_invalid");
  const expected =
    raw.expected === undefined
      ? undefined
      : authContext({
          version: 1,
          bearerToken: "validation-only",
          expected: raw.expected,
        }).expected;
  return {
    origin,
    sessionOnlyApproved: raw.sessionOnlyApproved === true,
    allowOperatorActivityTouch: raw.allowOperatorActivityTouch === true,
    expected,
  };
}
function authContext(raw: unknown): Auth {
  if (
    !record(raw) ||
    !keys(raw, ["version", "bearerToken", "expected"]) ||
    raw.version !== 1 ||
    typeof raw.bearerToken !== "string" ||
    !/^[A-Za-z0-9_.-]{1,16384}$/.test(raw.bearerToken)
  )
    fail("auth_context_invalid");
  const expected = raw.expected;
  if (
    !record(expected) ||
    !keys(expected, ["operatorId", "openId", "sourceUserId", "role"]) ||
    typeof expected.operatorId !== "string" ||
    !UUID.test(expected.operatorId) ||
    typeof expected.openId !== "string" ||
    expected.openId.length < 1 ||
    Array.from(expected.openId).length > 64 ||
    /[\u0000-\u001f\u007f]/.test(expected.openId) ||
    !Number.isSafeInteger(expected.sourceUserId) ||
    Number(expected.sourceUserId) < 1 ||
    Number(expected.sourceUserId) > 2147483647 ||
    typeof expected.role !== "string" ||
    !ROLES.has(expected.role)
  )
    fail("missing_nominated_identity_context");
  return {
    bearerToken: raw.bearerToken,
    expected: expected as Auth["expected"],
  };
}

/** Fail closed on new/reclassified REST reads; GET OAuth callback is intentionally excluded. */
export function deriveInventory(root = ROOT): ReadInventory {
  const files = [
    "server/_core/index.ts",
    "server/admin/deployment-readiness.ts",
    "server/admin/routes.ts",
    "server/_core/oauth.ts",
  ];
  const routes: ReadInventory["routes"] = [];
  for (const file of files) {
    const source = ts.createSourceFile(
      file,
      readFileSync(path.join(root, file), "utf8"),
      ts.ScriptTarget.Latest,
      true
    );
    function visit(node: ts.Node): void {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.getText(source) === "app" &&
        node.expression.name.text === "get"
      ) {
        const endpoint = node.arguments[0];
        const handler = node.arguments[1];
        if (
          !endpoint ||
          !ts.isStringLiteral(endpoint) ||
          !handler ||
          !(ts.isArrowFunction(handler) || ts.isFunctionExpression(handler))
        )
          fail("inventory_drift");
        const text = handler.getText(source);
        routes.push({
          path: endpoint.text,
          mode:
            endpoint.text === "/api/oauth/callback"
              ? "auth-issuance-excluded"
              : /actorFor\(req\)|sdk\.authenticateAdminRequest\(req\)/.test(
                    text
                  )
                ? "protected"
                : "public",
        });
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  routes.sort((a, b) => a.path.localeCompare(b.path));
  const source = readFileSync(
    path.join(root, "server/admin/parity-capabilities.ts"),
    "utf8"
  );
  const contract = source.slice(
    source.indexOf("const FUNCTION_CONTRACTS:"),
    source.indexOf("const EXECUTOR_TABLE_SELECT")
  );
  const nativeFunctions = [
    ...contract.matchAll(
      /name:\s*"([^"]+)",\s*argtypes:\s*"([^"]+)",\s*runtimeCallable:\s*(true|false)/g
    ),
  ].map(match => ({
    name: match[1],
    argtypes: match[2],
    runtimeCallable: match[3] === "true",
  }));
  return { version: 1, routes, nativeFunctions };
}
export function inventoryMatches(root = ROOT): boolean {
  const expected = JSON.parse(
    readFileSync(
      path.join(root, "scripts/verify-admin-release.manifest.json"),
      "utf8"
    )
  );
  // The actual runtime mounts REST only, never the retained appRouter/tRPC module.
  const index = readFileSync(path.join(root, "server/_core/index.ts"), "utf8");
  const mounted =
    [
      "registerAdminRoutes(app)",
      "registerOAuthRoutes(app)",
      "registerDeploymentReadinessRoute(",
    ].every(text => index.includes(text)) &&
    !/createExpressMiddleware|appRouter|\/api\/trpc/.test(index);
  const actual = deriveInventory(root);
  return (
    mounted &&
    actual.routes.length > 0 &&
    actual.nativeFunctions.length === 12 &&
    JSON.stringify(actual) === JSON.stringify(expected)
  );
}
function initialReceipt(): Receipt {
  return {
    version: 1,
    targetBound: false,
    errorCategory: null,
    checks: [],
    outcomes: {
      sourceCode: {
        inventoryMatches: false,
        errorCategory: "local_inventory_only",
      },
      liveness: null,
      connectivity: null,
      authDenial: null,
      schema: null,
      nativeCapabilityMetadata: null,
      actualAccount: {
        nominatedSessionVerified: null,
        roleCheck: null,
        identityCheck: null,
        errorCategory: "missing_nominated_session",
      },
      provider: { verified: null, errorCategory: "not_executed" },
      mfa: {
        verified: null,
        errorCategory: "provider_specific_evidence_required",
      },
      runtime: {
        httpVerified: null,
        exactSourceVerified: null,
        errorCategory: "deployment_source_not_attested",
      },
      oci: { verified: null, errorCategory: "not_executed" },
      nativeAction: {
        verified: null,
        errorCategory: "separate_action_fixture_target_approval_required",
      },
    },
    availableReadsPassed: false,
    releaseAcceptanceComplete: false,
  };
}
async function request(
  origin: string,
  endpoint: string,
  phase: string,
  fetchImpl: typeof fetch,
  token?: string
): Promise<{ check: Check; body: unknown }> {
  const check: Check = {
    endpoint,
    phase,
    httpStatus: null,
    accepted: false,
    errorCategory: null,
  };
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetchImpl(`${origin}${endpoint}`, {
      method: "GET",
      headers,
      redirect: "manual",
      credentials: "omit",
      signal: controller.signal,
      cache: "no-store",
    });
    check.httpStatus = response.status;
    if (
      (response.status >= 300 && response.status < 400) ||
      response.redirected ||
      (response.url && response.url !== `${origin}${endpoint}`)
    ) {
      controller.abort();
      check.errorCategory = "redirect_refused";
      return { check, body: null };
    }
    if (response.status !== 200 && response.status !== 503) {
      controller.abort();
      check.errorCategory =
        response.status === 401
          ? "unauthorized"
          : response.status === 403
            ? "forbidden"
            : response.status === 429
              ? "rate_limited"
              : "http_error";
      return { check, body: null };
    }
    if (
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("application/json")
    ) {
      controller.abort();
      check.errorCategory = "invalid_content_type";
      return { check, body: null };
    }
    reader = response.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > RESPONSE_LIMIT_BYTES) {
        controller.abort();
        check.errorCategory = "response_too_large";
        return { check, body: null };
      }
      chunks.push(value);
    }
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return { check, body };
  } catch {
    check.errorCategory = timedOut ? "timeout" : "network_or_response_error";
    return { check, body: null };
  } finally {
    clearTimeout(timer);
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
}
function assess(check: Check, body: unknown, valid: boolean): void {
  check.accepted = valid;
  if (!valid && !check.errorCategory)
    check.errorCategory = record(body)
      ? "readiness_false_or_contract_invalid"
      : "response_contract_invalid";
}
const SAFE_CATEGORIES = new Set([
  "approval_context_invalid",
  "target_not_approved",
  "protected_file_invalid",
  "missing_approval_context",
  "inventory_drift",
  "session_read_not_approved",
  "auth_mode_not_selected",
  "missing_nominated_session",
  "auth_context_invalid",
  "missing_nominated_identity_context",
]);
export async function verifyAdminRelease(
  options: Options,
  dependencies: Dependencies = {}
): Promise<Receipt> {
  const receipt = initialReceipt();
  try {
    if (!options.approvalFile) fail("missing_approval_context");
    // Reject malformed targets even before approval loading; exact binding always precedes auth loading.
    if (options.target !== undefined && !canonicalOrigin(options.target))
      fail("target_not_approved");
    const approval = approvalContext(
      (dependencies.loadApproval ?? loadProtectedJson)(options.approvalFile),
      options.target
    );
    receipt.targetBound = true;
    receipt.outcomes.sourceCode.inventoryMatches = (
      dependencies.inventory ?? inventoryMatches
    )();
    if (!receipt.outcomes.sourceCode.inventoryMatches) fail("inventory_drift");
    let auth: Auth | undefined;
    if (options.authFile && !options.sessionOnly)
      fail("auth_mode_not_selected");
    if (options.sessionOnly) {
      if (!approval.sessionOnlyApproved || !approval.allowOperatorActivityTouch)
        fail("session_read_not_approved");
      if (!options.authFile) fail("missing_nominated_session");
      if (!approval.expected) fail("missing_nominated_identity_context");
      auth = authContext(
        (dependencies.loadAuth ?? loadProtectedJson)(options.authFile)
      );
      if (
        Object.entries(approval.expected).some(
          ([key, value]) =>
            auth!.expected[key as keyof Auth["expected"]] !== value
        )
      )
        fail("missing_nominated_identity_context");
    }
    const fetchImpl = dependencies.fetchImpl ?? fetch;
    const publicReads = [
      "/api/health",
      "/api/ready",
      "/api/admin/status",
      "/api/admin/supabase/config",
    ];
    for (const endpoint of publicReads) {
      const { check, body } = await request(
        approval.origin,
        endpoint,
        "public",
        fetchImpl
      );
      const object = record(body) ? body : {};
      if (endpoint === "/api/health") {
        assess(
          check,
          body,
          check.httpStatus === 200 &&
            object.status === "ok" &&
            object.service === "circles-admin"
        );
        receipt.outcomes.liveness = check.accepted;
      }
      if (endpoint === "/api/ready") {
        check.readiness = object.ready === true;
        assess(check, body, check.httpStatus === 200 && object.ready === true);
        receipt.outcomes.connectivity = check.accepted;
      }
      if (endpoint === "/api/admin/status") {
        check.readiness = object.configured === true;
        assess(
          check,
          body,
          check.httpStatus === 200 &&
            typeof object.configured === "boolean" &&
            typeof object.enforcementReady === "boolean"
        );
      }
      if (endpoint === "/api/admin/supabase/config") {
        check.readiness = object.enabled === true;
        assess(
          check,
          body,
          check.httpStatus === 200 &&
            typeof object.enabled === "boolean" &&
            object.requireMfa === true
        );
      }
      receipt.checks.push(check);
    }
    for (const endpoint of [
      "/api/admin/session",
      "/api/admin/readiness",
      "/api/admin/schema",
      "/api/auth/me",
    ]) {
      const { check } = await request(
        approval.origin,
        endpoint,
        "anonymous_denial",
        fetchImpl
      );
      check.accepted =
        check.httpStatus === 401 && check.errorCategory === "unauthorized";
      if (check.accepted) check.errorCategory = null;
      receipt.checks.push(check);
    }
    receipt.outcomes.authDenial = receipt.checks
      .filter(check => check.phase === "anonymous_denial")
      .every(check => check.accepted);
    if (auth) {
      const { check, body } = await request(
        approval.origin,
        "/api/admin/session",
        "nominated_session",
        fetchImpl,
        auth.bearerToken
      );
      const actor = record(body) && record(body.actor) ? body.actor : {};
      check.roleCheck = actor.role === auth.expected.role;
      check.identityCheck =
        actor.operatorId === auth.expected.operatorId &&
        actor.openId === auth.expected.openId &&
        actor.id === auth.expected.sourceUserId;
      const expiry =
        record(body) && typeof body.expiresAt === "string"
          ? Date.parse(body.expiresAt)
          : NaN;
      assess(
        check,
        body,
        check.httpStatus === 200 &&
          check.roleCheck &&
          check.identityCheck &&
          expiry > Date.now()
      );
      receipt.checks.push(check);
      receipt.outcomes.actualAccount = {
        nominatedSessionVerified: check.accepted,
        roleCheck: check.roleCheck,
        identityCheck: check.identityCheck,
        errorCategory: check.accepted
          ? "session_only_not_provider_mfa_native_proof"
          : "nominated_session_not_verified",
      };
      if (check.accepted) {
        for (const endpoint of ["/api/admin/readiness", "/api/admin/schema"]) {
          const result = await request(
            approval.origin,
            endpoint,
            "nominated_readiness",
            fetchImpl,
            auth.bearerToken
          );
          const value = record(result.body) ? result.body : {};
          result.check.readiness = value.ready === true;
          result.check.nativeCapabilityReady = value.sourceWritesReady === true;
          const checkedAt =
            typeof value.checkedAt === "string"
              ? Date.parse(value.checkedAt)
              : NaN;
          const age = Date.now() - checkedAt;
          assess(
            result.check,
            result.body,
            result.check.httpStatus === 200 &&
              value.schema === "circles_app" &&
              value.projectRef === MOBILE_SCHEMA.projectRef &&
              value.tableCount === MOBILE_SCHEMA.tables.length &&
              age >= -5_000 &&
              age <= 30_000 &&
              value.source === "live" &&
              value.ready === true &&
              typeof value.sourceWritesReady === "boolean"
          );
          receipt.checks.push(result.check);
        }
        const reads = receipt.checks.filter(
          check => check.phase === "nominated_readiness"
        );
        receipt.outcomes.schema = reads.every(
          check => check.accepted && check.readiness
        );
        receipt.outcomes.nativeCapabilityMetadata = reads.every(
          check => check.accepted && check.nativeCapabilityReady
        );
      }
    }
    receipt.outcomes.runtime.httpVerified = receipt.outcomes.liveness;
    receipt.availableReadsPassed =
      receipt.checks.length > 0 &&
      receipt.checks.every(check => check.accepted);
    if (!receipt.availableReadsPassed)
      receipt.errorCategory = "available_read_failed";
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    receipt.errorCategory = SAFE_CATEGORIES.has(message)
      ? message
      : "verification_preflight_failed";
  }
  return receipt;
}
export function parseArguments(argv: string[]): Options {
  const result: Options = {};
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i];
    if (argument === "--session-only") {
      if (result.sessionOnly) fail("cli_arguments_invalid");
      result.sessionOnly = true;
      continue;
    }
    const argumentsByName: Record<
      string,
      "approvalFile" | "target" | "authFile" | undefined
    > = {
      "--approval-file": "approvalFile",
      "--target": "target",
      "--auth-file": "authFile",
    };
    const key = Object.hasOwn(argumentsByName, argument)
      ? argumentsByName[argument]
      : undefined;
    if (
      !key ||
      result[key] !== undefined ||
      !argv[i + 1] ||
      argv[i + 1].startsWith("--")
    )
      fail("cli_arguments_invalid");
    result[key] = argv[++i];
  }
  return result;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  if (process.argv.slice(2).join(" ") === "--help") {
    console.log(
      "Usage: pnpm exec tsx scripts/verify-admin-release.ts --approval-file /absolute/protected-approval.json [--target exact-approved-origin] [--session-only --auth-file /absolute/protected-auth.json]\nPublic/anonymous reads only by default; session-only requires separate approval of nominated identity and routine operator activity touch. No native, provider, SQL, deployment or service operations. Receipt deliberately never certifies complete release acceptance. Exit 0: available reads passed; 1: reads failed; 2: missing/refused context."
    );
  } else {
    let receipt: Receipt;
    try {
      receipt = await verifyAdminRelease(parseArguments(process.argv.slice(2)));
    } catch {
      receipt = initialReceipt();
      receipt.errorCategory = "cli_arguments_invalid";
    }
    console.log(JSON.stringify(receipt));
    process.exitCode = receipt.availableReadsPassed
      ? 0
      : receipt.checks.length
        ? 1
        : 2;
  }
}
// The verifier intentionally does not accept a receipt path or secret on argv.
// Source hashes for exact-deployment comparison remain operator-owned evidence.
