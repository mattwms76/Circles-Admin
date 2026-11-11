import { afterEach, describe, expect, it, vi } from "vitest";
import {
  mkdtempSync,
  writeFileSync,
  chmodSync,
  symlinkSync,
  rmSync,
  copyFileSync,
  mkdirSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  canonicalOrigin,
  deriveInventory,
  inventoryMatches,
  loadProtectedJson,
  parseArguments,
  verifyAdminRelease,
  ROOT,
  REQUEST_TIMEOUT_MS,
  RESPONSE_LIMIT_BYTES,
  type Dependencies,
  type Options,
} from "../../scripts/verify-admin-release";

const origin = "https://approved.example.com";
const expected = {
  operatorId: "12345678-1234-4234-9234-123456789abc",
  openId: "private-nominated-open-id",
  sourceUserId: 42,
  role: "owner",
};
const auth = { version: 1, bearerToken: "private.session.token", expected };
const approval = {
  version: 1,
  origin,
  sessionOnlyApproved: true,
  allowOperatorActivityTouch: true,
  expected,
};
const options: Options = {
  approvalFile: "/private/approved.json",
  target: origin,
};
const authenticatedOptions: Options = {
  ...options,
  sessionOnly: true,
  authFile: "/private/auth.json",
};
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function fetcher(
  input: Parameters<typeof fetch>[0],
  init?: RequestInit
): Promise<Response> {
  const endpoint = new URL(String(input)).pathname;
  if (endpoint === "/api/health")
    return Promise.resolve(
      json({
        status: "ok",
        service: "circles-admin",
        accidentalSecret: "never-report-public-secret",
      })
    );
  if (endpoint === "/api/ready") return Promise.resolve(json({ ready: true }));
  if (endpoint === "/api/admin/status")
    return Promise.resolve(
      json({
        configured: true,
        enforcementReady: false,
        message: "never-report-dsn",
      })
    );
  if (endpoint === "/api/admin/supabase/config")
    return Promise.resolve(
      json({
        enabled: false,
        requireMfa: true,
        publishableKey: "never-report-key",
      })
    );
  if (!(init?.headers as Record<string, string>)?.Authorization)
    return Promise.resolve(
      json(
        { error: "never-report-private-error", cookie: "never-report-cookie" },
        401
      )
    );
  if (endpoint === "/api/admin/session")
    return Promise.resolve(
      json({
        actor: {
          ...expected,
          id: expected.sourceUserId,
          name: "never-report-name",
        },
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        cookie: "never-report-cookie",
      })
    );
  return Promise.resolve(
    json({
      schema: "circles_app",
      projectRef: "vvclcsqletcxzoaayqzq",
      source: "live",
      ready: true,
      sourceWritesReady: true,
      tableCount: 27,
      checkedAt: new Date().toISOString(),
      diagnostics: [{ message: "never-report-database-detail" }],
      policies: { raw: "never-report-data" },
    })
  );
}
function dependencies(overrides: Partial<Dependencies> = {}): Dependencies {
  return {
    loadApproval: vi.fn(() => approval),
    loadAuth: vi.fn(() => auth),
    inventory: vi.fn(() => true),
    fetchImpl: vi.fn(fetcher),
    ...overrides,
  };
}
const temporary: string[] = [];
function temp(): string {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "circles-acceptance-unit-")
  );
  temporary.push(directory);
  return directory;
}
afterEach(() => {
  vi.useRealTimers();
  for (const directory of temporary.splice(0))
    rmSync(directory, { force: true, recursive: true });
});

describe("exact reviewed read inventory", () => {
  it("matches all 17 reviewed REST GETs and 12 immutable current capability signatures", () => {
    expect(inventoryMatches()).toBe(true);
    const inventory = deriveInventory();
    expect(inventory.routes).toHaveLength(17);
    expect(inventory.nativeFunctions).toHaveLength(12);
    expect(
      inventory.routes.filter(route => route.mode === "protected")
    ).toHaveLength(10);
    expect(
      inventory.routes.find(route => route.path === "/api/oauth/callback")?.mode
    ).toBe("auth-issuance-excluded");
    expect(inventory.routes.some(route => route.path.includes("trpc"))).toBe(
      false
    );
    expect(
      inventory.nativeFunctions.find(
        item => item.name === "native_circle_home_read"
      )?.argtypes
    ).toBe("uuid, text, text, text, integer");
  });
  it("refuses a changed manifest rather than automatically blessing drift", () => {
    const directory = temp();
    for (const filename of [
      "server/_core/index.ts",
      "server/_core/oauth.ts",
      "server/admin/routes.ts",
      "server/admin/deployment-readiness.ts",
      "server/admin/parity-capabilities.ts",
      "scripts/verify-admin-release.manifest.json",
    ]) {
      mkdirSync(path.dirname(path.join(directory, filename)), {
        recursive: true,
      });
      copyFileSync(path.join(ROOT, filename), path.join(directory, filename));
    }
    writeFileSync(
      path.join(directory, "server/admin/routes.ts"),
      '\napp.get("/api/admin/new-private-read", async () => {});\n',
      { flag: "a" }
    );
    expect(inventoryMatches(directory)).toBe(false);
  });
});

describe("approved target binding before auth loading", () => {
  it.each([
    "http://evil.example.com",
    "https://approved.example.com.evil.example.com",
    "https://sibling.example.com",
    "https://approved.example.com@evil.example.com",
    "https://user:password@approved.example.com",
    "https://approved.example.com:444",
    "https://approved.example.com:443",
    "https://APPROVED.example.com",
    " https://approved.example.com",
    "https://approved.example.com/",
    "https://approved.example.com/path",
    "https://approved.example.com?secret=jwt",
    "https://approved.example.com#secret",
    "https://approved.example.com\\@evil.example.com",
    "https://approved.example.com\n",
    "http://localhost:3000",
    "http://127.0.0.1:3001",
    "http://127.1:3000",
    "http://2130706433:3000",
    "https://approved.example.com.",
    "https://127.0.0.1",
    "https://[::1]",
    "https://other-3000.manus.computer",
  ])(
    "refuses %s without reading protected auth or sending requests",
    async target => {
      const deps = dependencies();
      const result = await verifyAdminRelease(
        { ...authenticatedOptions, target },
        deps
      );
      expect(result.errorCategory).toBe("target_not_approved");
      expect(deps.loadAuth).not.toHaveBeenCalled();
      expect(deps.fetchImpl).not.toHaveBeenCalled();
      expect(JSON.stringify(result)).not.toContain(target);
    }
  );
  it.each(["http://127.0.0.1:3000", "http://[::1]:3000", origin])(
    "accepts only an exactly approved canonical origin %s",
    async target => {
      const result = await verifyAdminRelease(
        { ...options, target },
        dependencies({ loadApproval: () => ({ version: 1, origin: target }) })
      );
      expect(canonicalOrigin(target)).toBe(target);
      expect(result.targetBound).toBe(true);
      expect(result.availableReadsPassed).toBe(true);
    }
  );
  it("does not use another canonical loopback or sibling hostname as an approval bypass", async () => {
    const deps = dependencies({
      loadApproval: () => ({ version: 1, origin: "http://127.0.0.1:3000" }),
    });
    expect(
      (
        await verifyAdminRelease(
          { ...authenticatedOptions, target: "http://[::1]:3000" },
          deps
        )
      ).errorCategory
    ).toBe("target_not_approved");
    expect(deps.loadAuth).not.toHaveBeenCalled();
  });
  it("missing approval, selected session, or nomination cannot become a passed check", async () => {
    const deps = dependencies();
    expect((await verifyAdminRelease({}, deps)).errorCategory).toBe(
      "missing_approval_context"
    );
    expect(
      (await verifyAdminRelease({ ...options, sessionOnly: true }, deps))
        .errorCategory
    ).toBe("missing_nominated_session");
    expect(deps.loadAuth).not.toHaveBeenCalled();
    const missing = dependencies({
      loadApproval: () => ({
        version: 1,
        origin,
        sessionOnlyApproved: true,
        allowOperatorActivityTouch: true,
      }),
    });
    expect(
      (await verifyAdminRelease(authenticatedOptions, missing)).errorCategory
    ).toBe("missing_nominated_identity_context");
    expect(missing.loadAuth).not.toHaveBeenCalled();
    expect(missing.fetchImpl).not.toHaveBeenCalled();
  });
  it("requires independent approval of session reads and the existing activity timestamp write", async () => {
    for (const changed of [
      { sessionOnlyApproved: false },
      { allowOperatorActivityTouch: false },
    ]) {
      const deps = dependencies({
        loadApproval: () => ({ ...approval, ...changed }),
      });
      const result = await verifyAdminRelease(authenticatedOptions, deps);
      expect(result.errorCategory).toBe("session_read_not_approved");
      expect(deps.loadAuth).not.toHaveBeenCalled();
      expect(deps.fetchImpl).not.toHaveBeenCalled();
    }
  });
  it("does not load auth in default public mode even if a path is supplied", async () => {
    const deps = dependencies();
    expect(
      (
        await verifyAdminRelease(
          { ...options, authFile: "/private/auth.json" },
          deps
        )
      ).errorCategory
    ).toBe("auth_mode_not_selected");
    expect(deps.loadAuth).not.toHaveBeenCalled();
  });
  it("refuses inventory drift before loading auth", async () => {
    const deps = dependencies({ inventory: () => false });
    expect(
      (await verifyAdminRelease(authenticatedOptions, deps)).errorCategory
    ).toBe("inventory_drift");
    expect(deps.loadAuth).not.toHaveBeenCalled();
    expect(deps.fetchImpl).not.toHaveBeenCalled();
  });
  it("requires private auth expectations to equal the separately nominated identity", async () => {
    const deps = dependencies({
      loadAuth: () => ({ ...auth, expected: { ...expected, role: "admin" } }),
    });
    expect(
      (await verifyAdminRelease(authenticatedOptions, deps)).errorCategory
    ).toBe("missing_nominated_identity_context");
    expect(deps.fetchImpl).not.toHaveBeenCalled();
  });
  it("handles malicious loader exceptions with fixed categories, not exception messages", async () => {
    const deps = dependencies({
      loadAuth: () => {
        throw new Error("secret-jwt-dsn-cookie");
      },
    });
    const result = await verifyAdminRelease(authenticatedOptions, deps);
    expect(result.errorCategory).toBe("verification_preflight_failed");
    expect(JSON.stringify(result)).not.toContain("secret-jwt-dsn-cookie");
    expect(deps.fetchImpl).not.toHaveBeenCalled();
  });
});

describe("protected input files and CLI", () => {
  it("accepts only an owner-only regular bounded JSON file", () => {
    const directory = temp();
    const filename = path.join(directory, "auth.json");
    writeFileSync(filename, JSON.stringify(auth), { mode: 0o600 });
    expect(loadProtectedJson(filename)).toEqual(auth);
    chmodSync(filename, 0o640);
    expect(() => loadProtectedJson(filename)).toThrow("protected_file_invalid");
    chmodSync(filename, 0o600);
    const link = path.join(directory, "link.json");
    symlinkSync(filename, link);
    expect(() => loadProtectedJson(link)).toThrow("protected_file_invalid");
    expect(() => loadProtectedJson(directory)).toThrow(
      "protected_file_invalid"
    );
    writeFileSync(filename, "x".repeat(32769));
    expect(() => loadProtectedJson(filename)).toThrow("protected_file_invalid");
    expect(() => loadProtectedJson("relative.json")).toThrow(
      "protected_file_invalid"
    );
  });
  it("refuses malformed JSON without echoing its contents", () => {
    const filename = path.join(temp(), "auth.json");
    writeFileSync(filename, "malformed-private-jwt", { mode: 0o600 });
    expect(() => loadProtectedJson(filename)).toThrow(
      /^protected_file_invalid$/
    );
  });
  it.each(
    [
      ["--bearer", "secret"],
      ["--cookie", "secret"],
      ["--database-url", "secret"],
      ["--native-action", "circle.home"],
      ["--target", origin, "--target", origin],
      ["--auth-file"],
      ["--session-only", "--session-only"],
    ].map(argv => ({ argv }))
  )(
    "rejects secret/mutation/arbitrary/duplicate CLI options %j",
    ({ argv }) => {
      expect(() => parseArguments(argv)).toThrow("cli_arguments_invalid");
    }
  );
  it("parses only target and protected file paths plus explicit session-only mode", () => {
    expect(
      parseArguments([
        "--approval-file",
        options.approvalFile!,
        "--target",
        origin,
        "--session-only",
        "--auth-file",
        authenticatedOptions.authFile!,
      ])
    ).toEqual(authenticatedOptions);
  });
  it.each([
    { ...auth, bearerToken: "bad\r\nheader" },
    { ...auth, expected: undefined },
    { ...auth, expected: { ...expected, sourceUserId: 0 } },
    { ...auth, expected: { ...expected, role: "platform-admin" } },
    { ...auth, cookie: "forbidden" },
  ])(
    "rejects malformed auth/context without making HTTP calls",
    async invalid => {
      const deps = dependencies({ loadAuth: () => invalid });
      const result = await verifyAdminRelease(authenticatedOptions, deps);
      expect(result.availableReadsPassed).toBe(false);
      expect(deps.fetchImpl).not.toHaveBeenCalled();
    }
  );
});

describe("bounded read-only execution and evidence boundaries", () => {
  it("default performs exactly four public and four anonymous denial reads, without credentials or data rows", async () => {
    const deps = dependencies();
    const result = await verifyAdminRelease(options, deps);
    expect(result.checks).toHaveLength(8);
    expect(result.availableReadsPassed).toBe(true);
    expect(result.releaseAcceptanceComplete).toBe(false);
    expect(result.outcomes.actualAccount.nominatedSessionVerified).toBeNull();
    expect(result.outcomes.schema).toBeNull();
    expect(deps.loadAuth).not.toHaveBeenCalled();
    for (const [target, init] of vi.mocked(deps.fetchImpl!).mock.calls) {
      expect(String(target).startsWith(origin + "/api/")).toBe(true);
      expect(init?.method).toBe("GET");
      expect(init?.redirect).toBe("manual");
      expect(init?.credentials).toBe("omit");
      expect(
        (init?.headers as Record<string, string>).Authorization
      ).toBeUndefined();
      expect(String(target)).not.toMatch(
        /snapshot|data|team|audit|handoffs|\/sessions|oauth|trpc|logout|native-action/
      );
      expect(init?.body).toBeUndefined();
    }
  });
  it("binds a nominated own session and reads only schema/readiness, never provider/MFA/OCI/native outcomes", async () => {
    const deps = dependencies();
    const result = await verifyAdminRelease(authenticatedOptions, deps);
    expect(result.checks).toHaveLength(11);
    expect(result.outcomes.actualAccount).toMatchObject({
      nominatedSessionVerified: true,
      roleCheck: true,
      identityCheck: true,
    });
    expect(result.outcomes.schema).toBe(true);
    expect(result.outcomes.nativeCapabilityMetadata).toBe(true);
    expect(result.outcomes.provider.verified).toBeNull();
    expect(result.outcomes.mfa.verified).toBeNull();
    expect(result.outcomes.oci.verified).toBeNull();
    expect(result.outcomes.nativeAction.verified).toBeNull();
    expect(result.outcomes.runtime.exactSourceVerified).toBeNull();
    expect(result.releaseAcceptanceComplete).toBe(false);
    const authenticated = vi
      .mocked(deps.fetchImpl!)
      .mock.calls.filter(
        ([, init]) => (init?.headers as Record<string, string>).Authorization
      );
    expect(
      authenticated.map(([target]) => new URL(String(target)).pathname)
    ).toEqual([
      "/api/admin/session",
      "/api/admin/readiness",
      "/api/admin/schema",
    ]);
    const text = JSON.stringify(result);
    for (const privateValue of [
      auth.bearerToken,
      expected.openId,
      expected.operatorId,
      origin,
      "never-report-",
    ])
      expect(text).not.toContain(privateValue);
  });
  it.each(["role", "openId", "id", "operatorId", "expiry", "unauthorized"])(
    "stops protected readiness when own session %s is not verified",
    async field => {
      const deps = dependencies({
        fetchImpl: vi.fn(async (input, init) => {
          if (
            String(input).endsWith("/api/admin/session") &&
            (init?.headers as Record<string, string>).Authorization
          ) {
            if (field === "unauthorized") return json({}, 401);
            const actor = {
              ...expected,
              id: expected.sourceUserId,
              [field]: "mismatch",
            };
            return json({
              actor,
              expiresAt:
                field === "expiry"
                  ? "invalid"
                  : new Date(Date.now() + 60000).toISOString(),
            });
          }
          return fetcher(input, init);
        }),
      });
      const result = await verifyAdminRelease(authenticatedOptions, deps);
      expect(result.outcomes.actualAccount.nominatedSessionVerified).toBe(
        false
      );
      expect(result.outcomes.schema).toBeNull();
      expect(result.checks).toHaveLength(9);
      expect(result.availableReadsPassed).toBe(false);
    }
  );
  it("coarse public connectivity never becomes schema or provider proof", async () => {
    const result = await verifyAdminRelease(options, dependencies());
    expect(result.outcomes.connectivity).toBe(true);
    expect(result.outcomes.schema).toBeNull();
    expect(result.outcomes.nativeCapabilityMetadata).toBeNull();
    expect(result.outcomes.provider.verified).toBeNull();
  });
  it("write capability false remains separate from structural read readiness", async () => {
    const result = await verifyAdminRelease(
      authenticatedOptions,
      dependencies({
        fetchImpl: async (input, init) => {
          if (
            (String(input).endsWith("/schema") ||
              String(input).endsWith("/readiness")) &&
            (init?.headers as Record<string, string>).Authorization
          )
            return json({
              schema: "circles_app",
              source: "live",
              projectRef: "vvclcsqletcxzoaayqzq",
              tableCount: 27,
              checkedAt: new Date().toISOString(),
              ready: true,
              sourceWritesReady: false,
            });
          return fetcher(input, init);
        },
      })
    );
    expect(result.outcomes.schema).toBe(true);
    expect(result.outcomes.nativeCapabilityMetadata).toBe(false);
    expect(result.releaseAcceptanceComplete).toBe(false);
  });
  it("captured-only readiness never passes as live schema", async () => {
    const result = await verifyAdminRelease(
      authenticatedOptions,
      dependencies({
        fetchImpl: async (input, init) => {
          if (
            (String(input).endsWith("/schema") ||
              String(input).endsWith("/readiness")) &&
            (init?.headers as Record<string, string>).Authorization
          )
            return json({
              schema: "circles_app",
              source: "captured",
              projectRef: "vvclcsqletcxzoaayqzq",
              tableCount: 27,
              checkedAt: new Date().toISOString(),
              ready: true,
              sourceWritesReady: true,
            });
          return fetcher(input, init);
        },
      })
    );
    expect(result.outcomes.schema).toBe(false);
    expect(result.availableReadsPassed).toBe(false);
  });
  it.each(["wrong-project", "wrong-count", "stale", "future", "missing-date"])(
    "refuses %s catalog context despite ready=true",
    async category => {
      const result = await verifyAdminRelease(
        authenticatedOptions,
        dependencies({
          fetchImpl: async (input, init) => {
            const response = await fetcher(input, init);
            if (
              (String(input).endsWith("/schema") ||
                String(input).endsWith("/readiness")) &&
              (init?.headers as Record<string, string>).Authorization
            ) {
              const body = await response.json();
              if (category === "wrong-project") body.projectRef = "unapproved";
              if (category === "wrong-count") body.tableCount = 28;
              if (category === "stale")
                body.checkedAt = new Date(Date.now() - 30001).toISOString();
              if (category === "future")
                body.checkedAt = new Date(Date.now() + 60000).toISOString();
              if (category === "missing-date") delete body.checkedAt;
              return json(body);
            }
            return response;
          },
        })
      );
      expect(result.outcomes.schema).toBe(false);
      expect(result.availableReadsPassed).toBe(false);
    }
  );
  it.each([200, 403, 503])(
    "anonymous status %s is not accepted as expected auth denial",
    async status => {
      const result = await verifyAdminRelease(
        options,
        dependencies({
          fetchImpl: async (input, init) => {
            if (String(input).endsWith("/api/admin/session"))
              return json({}, status);
            return fetcher(input, init);
          },
        })
      );
      expect(result.outcomes.authDenial).toBe(false);
    }
  );
  it("never follows redirects or forwards credentials to siblings", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://evil.example.com/steal" },
        })
    );
    const result = await verifyAdminRelease(
      authenticatedOptions,
      dependencies({ fetchImpl })
    );
    expect(
      result.checks.every(check => check.errorCategory === "redirect_refused")
    ).toBe(true);
    expect(fetchImpl.mock.calls).toHaveLength(9);
    expect(JSON.stringify(result)).not.toContain("evil.example.com");
  });
  it("rejects oversized or non-JSON responses without echoing content", async () => {
    const result = await verifyAdminRelease(
      options,
      dependencies({
        fetchImpl: async input =>
          String(input).endsWith("/api/health")
            ? json({ private: "x".repeat(RESPONSE_LIMIT_BYTES) })
            : new Response("private-payload", {
                headers: { "content-type": "text/html" },
              }),
      })
    );
    expect(result.checks[0].errorCategory).toBe("response_too_large");
    expect(result.checks[1].errorCategory).toBe("invalid_content_type");
    expect(JSON.stringify(result)).not.toContain("private-payload");
  });
  it("bounds headers/body time and makes no automatic retries", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) =>
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("private network endpoint")),
            { once: true }
          )
        )
    );
    const pending = verifyAdminRelease(options, dependencies({ fetchImpl }));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 8 + 1);
    const result = await pending;
    expect(fetchImpl).toHaveBeenCalledTimes(8);
    expect(
      result.checks.every(check => check.errorCategory === "timeout")
    ).toBe(true);
    expect(result.availableReadsPassed).toBe(false);
    expect(JSON.stringify(result)).not.toContain("private network endpoint");
  });
});
