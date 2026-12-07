// Author: Grok
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileTable } from "@shared/parity";
import { MOBILE_SCHEMA } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { createDemo } from "./demo";
import { useAdmin } from "./useAdmin";
import { adminDataFetch } from "./useData";
import { setStepUpToken, stepUpHeaders } from "./step-up";
import { DataWorkspace } from "@/pages/admin/DataWorkspace";

// Presentation-only diagnostics are unrelated to row/editor lifecycle; retain
// the real workspace, editor, confirmation, hooks and request helpers.
vi.mock("@/pages/admin/data-workspace/diagnostics-tabs", () => ({
  WorkspaceDiagnosticsTabs: () => null,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

function response(payload: unknown, status = 200): Response {
  return { ok: status < 400, status, json: async () => payload } as Response;
}
function snapshot() {
  const data = createDemo();
  data.actor = {
    ...data.actor,
    id: "synthetic-draft-owner",
    operatorId: "synthetic-draft-owner",
    role: "admin",
  };
  data.connection = {
    mode: "live",
    ready: true,
    writesReady: true,
    message: "Synthetic live connection",
  };
  data.totals = null;
  return data;
}
function Workspace({
  table,
  onConnecting,
}: {
  table: MobileTable;
  onConnecting: (pending: Promise<void>) => void;
}) {
  const admin = useAdmin();
  return (
    <>
      <button onClick={() => onConnecting(admin.connectLive())}>
        Connect synthetic live workspace
      </button>
      <output aria-label="Connection mode">{admin.data.connection.mode}</output>
      {admin.sessionExpired ? (
        <p role="status">Sign-in required after session loss</p>
      ) : null}
      <DataWorkspace
        data={admin.data}
        search=""
        initialTable={table}
        autoLoad
      />
    </>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  setStepUpToken(null);
});
afterEach(() => {
  vi.unstubAllGlobals();
  setStepUpToken(null);
});

describe("rendered source editor session-loss cleanup", () => {
  it.each(["users", "profiles"] as const)(
    "discards the real %s editor draft and loaded page on a source-panel 401",
    async table => {
      const user = userEvent.setup();
      vi.stubGlobal(
        "fetch",
        vi.fn((path: string) => {
          if (path === "/api/admin/status")
            return Promise.resolve(response({ configured: true }));
          if (path === "/api/admin/session")
            return Promise.resolve(response({}));
          if (path === "/api/admin/snapshot")
            return Promise.resolve(response(snapshot()));
          if (path === "/api/admin/schema")
            return Promise.resolve(
              response({
                schema: "circles_app",
                projectRef: MOBILE_SCHEMA.projectRef,
                capturedAt: MOBILE_SCHEMA.capturedAt,
                checkedAt: "2026-12-05T00:00:00Z",
                source: "live",
                ready: true,
                sourceWritesReady: true,
                policies: TABLE_POLICIES,
                tableCount: MOBILE_SCHEMA.tables.length,
                diagnostics: { issues: [], guidance: [], truncated: false },
              })
            );
          if (path.startsWith("/api/admin/data?"))
            return Promise.resolve(
              response({
                table,
                fields:
                  table === "users"
                    ? ["id", "suspended"]
                    : ["userId", "name", "handle", "bio"],
                rows:
                  table === "users"
                    ? [{ id: 42, suspended: false }]
                    : [
                        {
                          userId: 42,
                          name: "Original public name",
                          handle: "original",
                          bio: "Source biography",
                        },
                      ],
                total: 1,
                offset: 0,
                limit: 25,
                scope: "",
                notice: "Synthetic data only",
              })
            );
          if (path === "/api/admin/sessions")
            return Promise.resolve(
              response(
                { error: "Administrative authentication is required" },
                401
              )
            );
          throw new Error(`Unexpected synthetic route: ${path}`);
        })
      );
      let connection!: Promise<void>;
      render(
        <Workspace
          table={table}
          onConnecting={pending => {
            connection = pending;
          }}
        />
      );
      await user.click(
        screen.getByRole("button", { name: "Connect synthetic live workspace" })
      );
      // Snapshot -> schema -> auto-loaded page is a real hook/effect chain.
      // Await the actual connection promise and flush its updates before
      // querying actions; do not nest user-event's own async act wrapper.
      await act(async () => {
        await connection;
      });
      const label = table === "users" ? "Suspend account" : "Correct profile";
      const explorerRegion = screen
        .getAllByRole("region", { name: table })
        .find(
          region =>
            region.getAttribute("aria-labelledby") === "source-explorer-title"
        );
      expect(explorerRegion).toBeTruthy();
      const explorer = within(explorerRegion!);
      await user.click(await explorer.findByRole("button", { name: label }));
      if (table === "users") {
        await user.click(
          screen.getByRole("button", { name: "Review source action" })
        );
        const dialog = screen.getByRole("dialog", { name: /^Confirm / });
        await user.type(
          within(dialog).getByRole("textbox", {
            name: "Reason for this action",
          }),
          "Prior account confirmation draft"
        );
      } else {
        const input = screen.getByRole("textbox", { name: "Public name" });
        await user.clear(input);
        await user.type(input, "Prior account editable draft");
      }
      setStepUpToken("synthetic-prior-account-token");
      await act(async () => {
        await adminDataFetch("/api/admin/sessions").catch(() => undefined);
      });
      expect(
        screen
          .getByText("Sign-in required after session loss")
          .getAttribute("role")
      ).toBe("status");
      expect(screen.getByLabelText("Connection mode").textContent).toBe("demo");
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.queryByDisplayValue(/Prior account/)).toBeNull();
      expect(screen.queryByRole("button", { name: label })).toBeNull();
      expect(stepUpHeaders()).toEqual({});
    }
  );
});
