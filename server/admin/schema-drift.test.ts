import { describe, expect, it } from "vitest";
import { TABLE_POLICIES } from "../../shared/parity-policy";
import type { SourceParityStatus } from "../../shared/parity";
import { decorateSourceParity, diagnoseSourceParity } from "./schema-drift";

function status(
  overrides: Partial<SourceParityStatus> = {}
): SourceParityStatus {
  return {
    schema: "circles_app",
    projectRef: "captured-project",
    checkedAt: "2026-10-26T12:00:00.000Z",
    capturedAt: "2026-10-24",
    source: "live",
    ready: false,
    sourceWritesReady: false,
    issues: [],
    policies: TABLE_POLICIES,
    tableCount: 27,
    ...overrides,
  };
}

describe("schema-drift diagnostics", () => {
  it("maps known generated table drift and native capability drift into safe groups and blockers", () => {
    const diagnostics = diagnoseSourceParity(
      status({
        issues: [
          "users: missing relation",
          "profiles.name: type differs",
          "native_profile_correct: named operation is not executable by the admin runtime",
          "Native executor must be NOLOGIN",
        ],
      })
    );

    expect(diagnostics.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "TABLE_MISSING",
          group: expect.objectContaining({ kind: "table", table: "users" }),
          blocks: "read",
          expected: "Captured relation present",
          observed: "Not found",
          remediationKey: "restore-schema-contract",
        }),
        expect.objectContaining({
          code: "COLUMN_TYPE_MISMATCH",
          group: expect.objectContaining({ kind: "table", table: "profiles" }),
          blocks: "read",
        }),
        expect.objectContaining({
          code: "NATIVE_OPERATION_UNAVAILABLE",
          group: expect.objectContaining({
            kind: "capability",
            capability: "native-actions",
          }),
          blocks: "write",
        }),
        expect.objectContaining({
          code: "CAPABILITY_EXECUTOR_HARDENING",
          group: expect.objectContaining({
            kind: "capability",
            capability: "native-executor",
          }),
          blocks: "write",
        }),
      ])
    );
    expect(
      diagnostics.guidance.map((item: { key: string }) => item.key)
    ).toEqual(
      expect.arrayContaining([
        "restore-schema-contract",
        "restore-native-capability",
      ])
    );
  });

  it("classifies an unexpected enum as a read blocker without echoing its name", () => {
    const enumName = "circles_app.hidden_provider_enum";
    const diagnostics = diagnoseSourceParity(
      status({
        issues: [`${enumName}: unexpected enum`],
      })
    );
    expect(diagnostics.issues[0]).toMatchObject({
      code: "ENUM_METADATA_MISMATCH",
      blocks: "read",
      remediationKey: "restore-schema-contract",
    });
    expect(JSON.stringify(diagnostics)).not.toContain("hidden_provider_enum");
  });

  it("does not leak raw bearer, SQL, or function strings through diagnostics or decorated status", () => {
    const bearer = "Bearer eyJhbGciOiJIUzI1NiJ9.secret.signature";
    const sql = "SELECT private.rotate_provider_token('secret')";
    const rawFunction = "native_profile_correct";
    const input = status({
      issues: [
        `${bearer}; ${sql}`,
        `${rawFunction}: required signature is missing or overloaded`,
      ],
    });

    const diagnostics = diagnoseSourceParity(input);
    const decorated = decorateSourceParity(input);
    const serialized = JSON.stringify({ diagnostics, decorated });

    expect(serialized).not.toContain(bearer);
    expect(serialized).not.toContain(sql);
    expect(serialized).not.toContain(rawFunction);
    expect(diagnostics.issues[0]).toMatchObject({
      code: "UNRECOGNIZED_SOURCE_PARITY_ISSUE",
      blocks: "none",
    });
    expect(diagnostics.issues[1]).toMatchObject({
      code: "CAPABILITY_FUNCTION_CONTRACT",
      blocks: "write",
    });
    expect(decorated).not.toHaveProperty("issues");
  });

  it("caps raw findings at 100 and indicates truncation without copying unknown text", () => {
    const secretIssue =
      "Bearer very-secret SELECT pg_catalog.hidden_function()";
    const diagnostics = diagnoseSourceParity(
      status({
        issues: Array.from({ length: 101 }, () => secretIssue),
      })
    );

    expect(diagnostics.issues).toHaveLength(100);
    expect(diagnostics.truncated).toBe(true);
    expect(JSON.stringify(diagnostics)).not.toContain(secretIssue);
  });

  it("retains source/read/write flags and never infers false readiness as ready when the source has no issue text", () => {
    const input = status({
      source: "live",
      checkedAt: null,
      ready: false,
      sourceWritesReady: false,
      issues: [],
    });
    const decorated = decorateSourceParity(input);

    expect(decorated).toMatchObject({
      source: "live",
      checkedAt: null,
      ready: false,
      sourceWritesReady: false,
    });
    expect(decorated.diagnostics.issues).toContainEqual(
      expect.objectContaining({
        code: "SOURCE_READINESS_UNVERIFIED",
        blocks: "read",
      })
    );
  });

  it("marks captured metadata as non-live even if the caller supplies no producer issue", () => {
    const diagnostics = diagnoseSourceParity(
      status({
        source: "captured",
        checkedAt: null,
        ready: false,
        sourceWritesReady: false,
        issues: [],
      })
    );

    expect(diagnostics.issues).toContainEqual(
      expect.objectContaining({
        code: "CAPTURED_METADATA_ONLY",
        blocks: "read",
      })
    );
  });
});
