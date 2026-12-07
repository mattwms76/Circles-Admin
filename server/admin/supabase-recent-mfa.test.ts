// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { STEP_UP_MAX_AGE_SECONDS } from "./step-up";
import {
  SUPABASE_ADMIN_PROJECT_URL,
  SupabaseAdminAuthenticationError,
  verifySupabaseStepUpToken,
} from "./supabase-auth";

// No SDK, database, configuration lookup or real provider request is permitted
// in this policy suite. Provider acceptance is an injected synthetic response,
// not proof that any signature or actual provider claim was verified.
vi.mock("../db", () => ({
  adminDatabaseStatus: () => {
    throw new Error("Unexpected database configuration access");
  },
}));
vi.mock("../_core/sdk", () => ({
  AdminAuthenticationError: class extends Error {},
  sdk: {
    createSessionToken: () => {
      throw new Error("Unexpected application-session issuance");
    },
    authenticateAdminToken: () => {
      throw new Error("Unexpected application-session authentication");
    },
  },
}));
vi.mock("./config", () => ({
  configuredAdminOrigins: () => {
    throw new Error("Unexpected origin configuration access");
  },
}));

const now = new Date("2026-12-05T11:00:00.000Z");
const nowSeconds = now.getTime() / 1_000;
const recent = nowSeconds - 30;
const stale = nowSeconds - STEP_UP_MAX_AGE_SECONDS - 1;
const authUserId = "52c7c3e4-1b50-4b15-9cc7-9d55b1db4b7b";
const providerSessionId = "24e8c7a2-3ee5-4a24-9672-7d6b17a2bba7";

function tokenFor(
  overrides: Record<string, unknown> = {},
  serialize: (claims: Record<string, unknown>) => string = JSON.stringify
): string {
  const claims = {
    iss: `${SUPABASE_ADMIN_PROJECT_URL}/auth/v1`,
    aud: "authenticated",
    sub: authUserId,
    session_id: providerSessionId,
    exp: nowSeconds + 600,
    iat: nowSeconds - 5,
    role: "authenticated",
    aal: "aal2",
    ...overrides,
  };
  return [
    Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
      "base64url"
    ),
    Buffer.from(serialize(claims)).toString("base64url"),
    "synthetic-signature-not-cryptographically-verified",
  ].join(".");
}

function options(providerUserId = authUserId, status = 200) {
  const fetchImplementation = vi.fn(
    async () =>
      new Response(JSON.stringify({ id: providerUserId }), {
        status,
        headers: { "content-type": "application/json" },
      })
  ) as unknown as typeof fetch;
  return {
    env: {
      CIRCLES_ADMIN_SUPABASE_URL: SUPABASE_ADMIN_PROJECT_URL,
      CIRCLES_ADMIN_SUPABASE_PUBLISHABLE_KEY:
        "sb_publishable_recent_mfa_unit_test",
    },
    fetchImplementation,
    now: () => now,
  };
}

async function expectRejected(claims: Record<string, unknown>) {
  const verificationOptions = options();
  await expect(
    verifySupabaseStepUpToken(tokenFor(claims), verificationOptions)
  ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
  expect(verificationOptions.fetchImplementation).toHaveBeenCalledOnce();
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("provider-supported recent MFA policy", () => {
  it("rejects refresh-only iat without MFA evidence", async () => {
    await expectRejected({ iat: nowSeconds - 1 });
  });

  it.each([
    ["missing", undefined],
    ["empty", []],
    ["null", null],
    ["object instead of array", { method: "totp", timestamp: recent }],
    ["string instead of array", "totp"],
    ["non-object entry", ["totp"]],
    ["null entry", [null]],
    ["empty entry", [{}]],
    ["missing method", [{ timestamp: recent }]],
    ["numeric method", [{ method: 1, timestamp: recent }]],
    ["missing timestamp", [{ method: "totp" }]],
    ["string timestamp", [{ method: "totp", timestamp: String(recent) }]],
    ["null timestamp", [{ method: "totp", timestamp: null }]],
    ["boolean timestamp", [{ method: "totp", timestamp: true }]],
    ["object timestamp", [{ method: "totp", timestamp: { seconds: recent } }]],
    [
      "malformed entry beside valid MFA",
      [{ method: "totp", timestamp: recent }, null],
    ],
  ])("rejects %s AMR rather than falling back to iat", async (_label, amr) => {
    await expectRejected({ amr });
  });

  it.each([
    "password",
    "oauth",
    "sso/saml",
    "otp",
    "token_refresh",
    "recovery",
    "magiclink",
    "mfa/totp",
    "mfa/_totp",
    "mfa/phone",
    "TOTP",
    "totp ",
  ])("does not count recent %s as documented TOTP MFA", async method => {
    await expectRejected({
      amr: [
        { method, timestamp: recent },
        { method: "totp", timestamp: stale },
      ],
    });
  });

  it("rejects fresh auth_time even when genuine MFA is stale", async () => {
    await expectRejected({
      auth_time: recent,
      amr: [{ method: "totp", timestamp: stale }],
    });
  });

  it("rejects auth_time-only freshness", async () => {
    await expectRejected({ auth_time: recent });
  });

  it.each([
    ["stale", stale],
    ["negative", -1],
    ["epoch zero", 0],
    ["future", nowSeconds + 1],
    ["fractionally future", nowSeconds + 0.0001],
    ["milliseconds instead of seconds", now.getTime()],
    ["unrepresentably large", Number.MAX_VALUE],
  ])("rejects a %s MFA timestamp", async (_label, timestamp) => {
    await expectRejected({ amr: [{ method: "totp", timestamp }] });
  });

  it.each(["1e400", "-1e400"])(
    "rejects nonfinite numeric MFA timestamps encoded as %s",
    async literal => {
      const token = tokenFor(
        { amr: [{ method: "totp", timestamp: "nonfinite-fixture" }] },
        claims => JSON.stringify(claims).replace('"nonfinite-fixture"', literal)
      );
      await expect(
        verifySupabaseStepUpToken(token, options())
      ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
    }
  );

  it("rejects a future MFA entry even beside a recent valid MFA entry", async () => {
    await expectRejected({
      amr: [
        { method: "totp", timestamp: recent },
        { method: "totp", timestamp: nowSeconds + 1 },
      ],
    });
  });

  it("accepts genuine recent documented TOTP and returns the MFA event time", async () => {
    const verificationOptions = options();
    const token = tokenFor({
      iat: nowSeconds - 1,
      auth_time: stale,
      amr: [
        { method: "password", timestamp: nowSeconds - 2 },
        { method: "totp", timestamp: recent },
      ],
    });
    await expect(
      verifySupabaseStepUpToken(token, verificationOptions)
    ).resolves.toEqual({
      authUserId,
      providerSessionId,
      tokenExpiresAt: new Date((nowSeconds + 600) * 1_000),
      issuedAt: new Date(recent * 1_000),
    });
    expect(verificationOptions.fetchImplementation).toHaveBeenCalledWith(
      `${SUPABASE_ADMIN_PROJECT_URL}/auth/v1/user`,
      expect.objectContaining({
        method: "GET",
        redirect: "error",
        headers: expect.objectContaining({ authorization: `Bearer ${token}` }),
      })
    );
  });

  it("uses the latest documented MFA event regardless of array order", async () => {
    await expect(
      verifySupabaseStepUpToken(
        tokenFor({
          amr: [
            { method: "totp", timestamp: stale },
            { method: "totp", timestamp: recent },
            { method: "password", timestamp: nowSeconds - 1 },
          ],
        }),
        options()
      )
    ).resolves.toMatchObject({ issuedAt: new Date(recent * 1_000) });
  });

  it.each([0, STEP_UP_MAX_AGE_SECONDS])(
    "accepts MFA age %s seconds within the unchanged bounded window",
    async age => {
      await expect(
        verifySupabaseStepUpToken(
          tokenFor({ amr: [{ method: "totp", timestamp: nowSeconds - age }] }),
          options()
        )
      ).resolves.toMatchObject({
        issuedAt: new Date((nowSeconds - age) * 1_000),
      });
    }
  );

  it.each([
    ["aal1", { aal: "aal1" }],
    ["missing provider session", { session_id: undefined }],
    ["expired provider token", { exp: nowSeconds - 1 }],
    ["wrong issuer", { iss: "https://other.example.test/auth/v1" }],
    ["wrong audience", { aud: "anon" }],
  ])("preserves %s rejection despite recent MFA", async (_label, claims) => {
    await expectRejected({
      ...claims,
      amr: [{ method: "totp", timestamp: recent }],
    });
  });

  it("preserves provider subject/user equality despite recent MFA", async () => {
    await expect(
      verifySupabaseStepUpToken(
        tokenFor({ amr: [{ method: "totp", timestamp: recent }] }),
        options("704eec50-c7cc-4c73-99b1-aa8e861aad55")
      )
    ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
  });

  it("never lets recent MFA bypass provider rejection", async () => {
    await expect(
      verifySupabaseStepUpToken(
        tokenFor({ amr: [{ method: "totp", timestamp: recent }] }),
        options(authUserId, 401)
      )
    ).rejects.toBeInstanceOf(SupabaseAdminAuthenticationError);
  });
});
