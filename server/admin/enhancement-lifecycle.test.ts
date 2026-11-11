// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import * as demo from "../../client/src/admin/demo";
import AuditExportPanel from "../../client/src/admin/AuditExportPanel";
import SessionControls from "../../client/src/admin/SessionControls";
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("../../client/src/admin/useData", async importOriginal => {
  const original =
    await importOriginal<typeof import("../../client/src/admin/useData")>();
  return { ...original, adminDataFetch: mocks.fetch };
});
beforeEach(() => {
  vi.spyOn(demo, "downloadCsv").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mocks.fetch.mockReset();
});
function live(operatorId = "current-operator") {
  const data = demo.createDemo();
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
function privateExport() {
  return {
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
  };
}
function expectNoPrivateExport() {
  expect(demo.downloadCsv).not.toHaveBeenCalled();
  expect(screen.queryByText(/Exported 1 record/)).toBeNull();
  expect(screen.queryByText("Old private operator")).toBeNull();
  expect(screen.queryByText("old-private-note")).toBeNull();
}
describe("enhancement account lifecycle", () => {
  it("observes the actual CSV sink for an authorized current-account export", async () => {
    mocks.fetch.mockResolvedValueOnce(privateExport());
    const user = userEvent.setup();
    render(React.createElement(AuditExportPanel, { data: live() }));
    await user.click(screen.getByRole("button", { name: "Export audit CSV" }));
    await waitFor(() => expect(demo.downloadCsv).toHaveBeenCalledOnce());
    expect(demo.downloadCsv).toHaveBeenCalledWith(
      expect.stringMatching(/^circles-admin-audit-.*\.csv$/),
      [
        {
          timestamp: "2026-10-26T00:00:00.000Z",
          actor: "Old private operator",
          role: "admin",
          action: "fixture.review",
          target: "post",
          targetId: "1",
          note: "old-private-note",
        },
      ]
    );
    expect(screen.getByText(/Exported 1 record/)).toBeTruthy();
  });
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
    await act(async () => pending.resolve(privateExport()));
    expectNoPrivateExport();
  });
  it.each(["account", "role", "mode"] as const)(
    "does not download a completed export after only its %s changes",
    async change => {
      const pending = deferred<unknown>();
      mocks.fetch.mockReturnValueOnce(pending.promise);
      const user = userEvent.setup();
      const view = render(
        React.createElement(AuditExportPanel, { data: live() })
      );
      await user.click(
        screen.getByRole("button", { name: "Export audit CSV" })
      );
      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
      const next = live(change === "account" ? "other-operator" : undefined);
      if (change === "role") next.actor.role = "moderator";
      if (change === "mode") next.connection.mode = "demo";
      view.rerender(React.createElement(AuditExportPanel, { data: next }));
      await act(async () => pending.resolve(privateExport()));
      expectNoPrivateExport();
    }
  );
  it("does not download a completed export after its route unmounts", async () => {
    const pending = deferred<unknown>();
    mocks.fetch.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    const view = render(
      React.createElement(AuditExportPanel, { data: live() })
    );
    await user.click(screen.getByRole("button", { name: "Export audit CSV" }));
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledOnce());
    const [, options] = mocks.fetch.mock.calls[0] as [string, RequestInit];
    view.unmount();
    expect(options.signal?.aborted).toBe(true);
    await act(async () => pending.resolve(privateExport()));
    expectNoPrivateExport();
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
