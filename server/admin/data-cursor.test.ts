// Author: Grok
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DATA_CURSOR_MAX_LIMIT,
  bindDataCursor,
  decodeDataCursor,
  encodeDataCursor,
  type DataCursorPayload,
} from "./data-cursor";
import { AdminServiceError } from "./service";

beforeEach(() => {
  // Cursor keys derive from the server-only signing secret.
  vi.stubEnv(
    "CIRCLES_ADMIN_SESSION_SECRET",
    "cursor-test-secret-0123456789abcdef"
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const FINGERPRINT = "a".repeat(64);
const OTHER_FINGERPRINT = "b".repeat(64);

function payload(
  overrides: Partial<DataCursorPayload> = {}
): DataCursorPayload {
  return {
    version: 1,
    table: "users",
    q: "",
    scope: null,
    limit: 20,
    anchorId: 17,
    anchorCreatedAt: null,
    ...overrides,
  };
}

function decodeOrThrow(encoded: string, fingerprint = FINGERPRINT) {
  return () => decodeDataCursor(encoded, fingerprint);
}

describe("data page cursors", () => {
  it("round-trips a signed payload for the same session fingerprint", () => {
    const encoded = encodeDataCursor(
      payload({
        table: "posts",
        anchorCreatedAt: "2026-10-05T12:00:00.000Z",
      }),
      FINGERPRINT
    );
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    // The encoded cursor never carries readable row text.
    expect(encoded).not.toContain("posts");
    expect(decodeDataCursor(encoded, FINGERPRINT)).toEqual(
      payload({
        table: "posts",
        anchorCreatedAt: "2026-10-05T12:00:00.000Z",
      })
    );
  });

  it("rejects a cursor from another session fingerprint", () => {
    const encoded = encodeDataCursor(payload(), FINGERPRINT);
    expect(decodeOrThrow(encoded, OTHER_FINGERPRINT)).toThrow(
      AdminServiceError
    );
    expect(decodeOrThrow(encoded, OTHER_FINGERPRINT)).toThrow(
      "cursor is invalid"
    );
  });

  it("rejects tampered, malformed, and oversized cursors before any query", () => {
    const encoded = encodeDataCursor(payload(), FINGERPRINT);
    const [body, signature] = encoded.split(".");
    const flipped = `${body!.slice(0, -2)}${body!.slice(-1) === "A" ? "B" : "A"}.${signature}`;
    expect(decodeOrThrow(flipped)).toThrow(AdminServiceError);
    expect(decodeOrThrow("not-a-cursor")).toThrow(AdminServiceError);
    expect(decodeOrThrow(`${body}.${signature}.extra`)).toThrow(
      AdminServiceError
    );
    expect(decodeOrThrow("")).toThrow(AdminServiceError);
    expect(decodeOrThrow(`${"A".repeat(1_025)}.${signature}`)).toThrow(
      AdminServiceError
    );
    const forged = `${Buffer.from(
      JSON.stringify(payload({ anchorId: 999_999 })),
      "utf8"
    ).toString("base64url")}.${signature}`;
    expect(decodeOrThrow(forged)).toThrow(AdminServiceError);
  });

  it("validates every payload field and caps the cursor limit", () => {
    const encode = (overrides: Partial<DataCursorPayload>) =>
      encodeDataCursor(payload(overrides), FINGERPRINT);
    expect(
      decodeOrThrow(
        encodeDataCursor(
          { ...payload(), version: 2 } as unknown as DataCursorPayload,
          FINGERPRINT
        )
      )
    ).toThrow(AdminServiceError);
    expect(decodeOrThrow(encode({ table: "circles" as never }))).toThrow(
      AdminServiceError
    );
    expect(decodeOrThrow(encode({ q: "x".repeat(129) }))).toThrow(
      AdminServiceError
    );
    expect(decodeOrThrow(encode({ scope: 0 }))).toThrow(AdminServiceError);
    expect(decodeOrThrow(encode({ limit: DATA_CURSOR_MAX_LIMIT + 1 }))).toThrow(
      AdminServiceError
    );
    expect(
      decodeDataCursor(encode({ limit: DATA_CURSOR_MAX_LIMIT }), FINGERPRINT)
    ).toMatchObject({ limit: DATA_CURSOR_MAX_LIMIT });
    expect(decodeOrThrow(encode({ anchorId: 0 }))).toThrow(AdminServiceError);
    expect(
      decodeOrThrow(encode({ anchorCreatedAt: "2026-10-05T12:00:00+00:00" }))
    ).toThrow(AdminServiceError);
    expect(
      decodeDataCursor(
        encode({ table: "users", anchorCreatedAt: "2026-10-05T12:00:00.000Z" }),
        FINGERPRINT
      )
    ).toMatchObject({ anchorCreatedAt: "2026-10-05T12:00:00.000Z" });
  });

  it("binds a decoded cursor to the exact requested filters", () => {
    const binding = {
      table: "users" as const,
      q: "",
      scope: null,
      limit: 20,
    };
    expect(() => bindDataCursor(payload({ table: "posts" }), binding)).toThrow(
      AdminServiceError
    );
    expect(() => bindDataCursor(payload({ q: "needle" }), binding)).toThrow(
      AdminServiceError
    );
    expect(() => bindDataCursor(payload({ scope: 44 }), binding)).toThrow(
      AdminServiceError
    );
    expect(() => bindDataCursor(payload({ limit: 21 }), binding)).toThrow(
      AdminServiceError
    );
    expect(() =>
      bindDataCursor(payload({ table: "posts", anchorCreatedAt: null }), {
        ...binding,
        table: "posts",
      })
    ).toThrow(AdminServiceError);
    expect(() =>
      bindDataCursor(
        payload({ anchorCreatedAt: "2026-10-05T12:00:00.000Z" }),
        binding
      )
    ).toThrow(AdminServiceError);
    expect(bindDataCursor(payload({ anchorId: 8 }), binding)).toMatchObject({
      anchorId: 8,
    });
  });
});

describe("data page cursor key derivation", () => {
  it("rejects a cursor forged with the session fingerprint as the key", () => {
    const { createHmac } =
      require("node:crypto") as typeof import("node:crypto");
    const payload = Buffer.from(
      JSON.stringify({
        version: 1,
        table: "circles",
        q: { search: "" },
        scope: { kind: "all" },
        limit: 25,
      }),
      "utf8"
    ).toString("base64url");
    // The old (forgeable) key was the fingerprint itself, which is sha256(jti)
    // and therefore readable from the holder's own session JWT.
    const forged = createHmac("sha256", FINGERPRINT)
      .update(`circles-admin:data-page:${payload}`)
      .digest("base64url");
    expect(() => decodeDataCursor(`${payload}.${forged}`, FINGERPRINT)).toThrow(
      /does not match this data page/
    );
  });
});
