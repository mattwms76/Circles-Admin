// @vitest-environment jsdom
// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { createDemo } from "../../client/src/admin/demo";
import AuditExportPanel from "../../client/src/admin/AuditExportPanel";
import SessionControls from "../../client/src/admin/SessionControls";
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), csv: vi.fn() }));
vi.mock("../../client/src/admin/useData", async importOriginal => {
  const original =
    await importOriginal<typeof import("../../client/src/admin/useData")>();
  return { ...original, adminDataFetch: mocks.fetch };
});
vi.mock("../../client/src/admin/ui", async importOriginal => {
  const original =
    await importOriginal<typeof import("../../client/src/admin/ui")>();
  return { ...original, downloadCsv: mocks.csv };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function live(operatorId = "current-operator") {
  const data = createDemo();
  data.connection.mode = "live";
  data.actor.role = "admin";
  data.actor.operatorId = operatorId;
  return data;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(res => {
    resolve = res;
  });
  return { promise, resolve };
}
describe("enhancement account lifecycle", () => {
  it("does not download a completed old-account export after role/account switch", async () => {
    const pending = deferred<unknown>();
    mocks.fetch.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    const view = render(
      React.createElement(AuditExportPanel, { data: live() })
    );
    await user.click(screen.getByRole("button", { name: "Export audit CSV" }));
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    const next = live("other-operator");
    next.actor.role = "analyst";
    view.rerender(React.createElement(AuditExportPanel, { data: next }));
    await act(async () =>
      pending.resolve({
        entries: [
          {
            id: "10000000-0000-0000-0000-000000000001",
            actor: "Old private operator",
            actorRole: "admin",
            action: "fixture.review",
            target: "post",
            targetId: "1",
            note: "old-private-note",
            createdAt: "2026-10-26T00:00:00.000Z",
          },
        ],
        nextCursor: null,
        cap: 100,
        truncated: false,
        asOf: "2026-10-26T10:00:00.000Z",
      })
    );
    expect(mocks.csv).not.toHaveBeenCalled();
    expect(screen.queryByText(/Exported 1 record/)).toBeNull();
  });
  it("does not download a completed export after its route unmounts", async () => {
    const pending = deferred<unknown>();
    mocks.fetch.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    const view = render(
      React.createElement(AuditExportPanel, { data: live() })
    );
    await user.click(screen.getByRole("button", { name: "Export audit CSV" }));
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () =>
      pending.resolve({
        entries: [],
        nextCursor: null,
        cap: 100,
        truncated: false,
        asOf: "2026-10-26T10:00:00.000Z",
      })
    );
    expect(mocks.csv).not.toHaveBeenCalled();
  });
  it("hides stale team-session posture on identity/role change even without a parent key", async () => {
    const pending = deferred<unknown>();
    mocks.fetch.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({
      self: {
        currentSessionExpiresAt: "2099-01-01T00:00:00.000Z",
        otherActiveSessionCount: 0,
        currentSessionPreserved: true,
      },
    });
    const view = render(
      React.createElement(SessionControls, { data: live(), team: true })
    );
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    const next = live("other-operator");
    next.actor.role = "moderator";
    view.rerender(
      React.createElement(SessionControls, { data: next, team: true })
    );
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
    await act(async () =>
      pending.resolve({
        self: {
          currentSessionExpiresAt: "2099-01-01T00:00:00.000Z",
          otherActiveSessionCount: 999999,
          currentSessionPreserved: true,
        },
        team: {
          operators: [
            {
              operatorName: "Old private operator",
              role: "owner",
              activeSessionCount: 8888,
              nextSessionExpiryAt: null,
            },
          ],
        },
      })
    );
    expect(screen.queryByText("Old private operator")).toBeNull();
    expect(screen.queryByText(/999999/)).toBeNull();
    expect(screen.queryByText(/8888/)).toBeNull();
  });
});
