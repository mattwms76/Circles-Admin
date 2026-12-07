// @vitest-environment jsdom
// Author: Grok
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TABLE_POLICIES } from "../../shared/parity-policy";
import type { SourceParityDiagnostics } from "../../shared/enhancements/schema-drift";
import type { SourceParityStatus } from "../../shared/parity";
import SchemaDriftPanel from "../../client/src/admin/SchemaDriftPanel";

afterEach(cleanup);

function status(
  overrides: Partial<SourceParityStatus> = {}
): SourceParityStatus {
  return {
    schema: "circles_app",
    projectRef: "captured-project",
    checkedAt: "2026-10-26T12:00:00.000Z",
    capturedAt: "2026-10-24",
    source: "live",
    ready: true,
    sourceWritesReady: true,
    issues: [],
    policies: TABLE_POLICIES,
    tableCount: 27,
    ...overrides,
  };
}

const diagnostics: SourceParityDiagnostics = {
  truncated: false,
  issues: [
    {
      code: "COLUMN_TYPE_MISMATCH",
      group: { kind: "table", table: "users", label: "Table: users" },
      blocks: "read",
      summary: "A captured column type differs from live metadata.",
      expected: "integer",
      remediationKey: "restore-schema-contract",
    },
    {
      code: "TABLE_RLS_MISMATCH",
      group: { kind: "table", table: "users", label: "Table: users" },
      blocks: "read",
      summary:
        "The table row-level security setting differs from captured metadata.",
      remediationKey: "restore-schema-contract",
    },
    {
      code: "NATIVE_OPERATION_UNAVAILABLE",
      group: {
        kind: "capability",
        capability: "native-actions",
        label: "Native actions",
      },
      blocks: "write",
      summary:
        "A reviewed source action is not callable by the administrator runtime.",
      remediationKey: "restore-native-capability",
    },
  ],
  guidance: [
    {
      key: "restore-schema-contract",
      title: "Restore the reviewed schema contract",
      steps: ["Have the authorized schema owner review the discrepancy."],
    },
    {
      key: "restore-native-capability",
      title: "Restore the reviewed native capability",
      steps: ["Keep direct source-table writes unavailable."],
    },
  ],
};

describe("SchemaDriftPanel", () => {
  it("distinguishes a checked live read drift from disabled writes and groups findings in a native accordion", async () => {
    const user = userEvent.setup();
    render(
      createElement(SchemaDriftPanel, {
        status: status({ ready: false, sourceWritesReady: false }),
        diagnostics,
      })
    );

    expect(
      screen.getByText("Live metadata check at 26 Oct 2026, 12:00:00 UTC.")
    ).toBeTruthy();
    expect(screen.getAllByText("Read drift detected").length).toBeGreaterThan(
      0
    );
    expect(screen.getByText("Writes disabled")).toBeTruthy();
    expect(screen.getByText("Table: users")).toBeTruthy();
    expect(screen.getByText("2 findings")).toBeTruthy();

    const summary = screen.getByText("Table: users").closest("summary");
    const details = summary?.closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(
      screen.getByText("A captured column type differs from live metadata.")
    ).toBeTruthy();
    await user.click(summary!);
    expect(details.open).toBe(true);
    expect(screen.getByText("Expected: integer.")).toBeTruthy();
    expect(screen.getByText("Safe remediation guidance")).toBeTruthy();
  });

  it("labels captured metadata and uses a fixed safe fallback when diagnostics are absent", () => {
    const rawIssue = "Bearer private-token SELECT secret_function()";
    render(
      createElement(SchemaDriftPanel, {
        status: status({
          source: "captured",
          checkedAt: null,
          ready: false,
          sourceWritesReady: false,
          issues: [rawIssue],
        }),
      })
    );

    expect(
      screen.getAllByText("Captured metadata only").length
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(
        "Captured schema evidence from 2026-10-24; no live inspection is represented."
      )
    ).toBeTruthy();
    expect(screen.getByText("CAPTURED_METADATA_ONLY")).toBeTruthy();
    expect(screen.queryByText(rawIssue)).toBeNull();
    expect(screen.queryByText("secret_function")).toBeNull();
  });

  it("reports a safe inspection error when a captured response includes the typed live-unavailable diagnostic", () => {
    const unavailable: SourceParityDiagnostics = {
      issues: [
        {
          code: "LIVE_METADATA_UNAVAILABLE",
          group: {
            kind: "capability",
            capability: "source-availability",
            label: "Source availability",
          },
          blocks: "read",
          summary:
            "A current live source metadata check was unavailable; captured metadata is shown instead.",
          remediationKey: "verify-live-source",
        },
      ],
      truncated: false,
      guidance: [
        {
          key: "verify-live-source",
          title: "Verify the live source check",
          steps: ["Run the bounded metadata check again."],
        },
      ],
    };
    render(
      createElement(SchemaDriftPanel, {
        status: status({
          source: "captured",
          checkedAt: null,
          ready: false,
          sourceWritesReady: false,
        }),
        diagnostics: unavailable,
      })
    );

    expect(screen.getByText("Live metadata check unavailable")).toBeTruthy();
    expect(
      screen.getByText(
        "Inspection error: live metadata was unavailable; captured schema evidence is shown."
      )
    ).toBeTruthy();
  });
});
