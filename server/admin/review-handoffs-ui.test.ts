// @vitest-environment jsdom
// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AdminSnapshot } from "../../shared/admin";
import { ReviewHandoffsPanel } from "../../client/src/admin/ReviewHandoffsPanel";

function snapshot(
  mode: "demo" | "live",
  actorId = "operator-a"
): AdminSnapshot {
  return {
    actor: {
      id: actorId,
      operatorId: actorId,
      name: "Panel operator",
      role: "moderator",
    },
    users: [],
    circles: [],
    posts: [],
    reports: [],
    streams: [],
    team: [],
    audit: [],
    settings: {
      appName: "Circles",
      supportEmail: "support@example.test",
      description: "",
      registrationsOpen: true,
      circleCreationEnabled: true,
      liveStreamingEnabled: true,
      maintenanceMode: false,
      maxUploadMb: 20,
      reportThreshold: 3,
    },
    analytics: [],
    totals: { users: 0, circles: 0, posts: 0, activeUsers: 0 },
    connection: {
      mode,
      ready: mode === "live",
      writesReady: mode === "live",
      message: "Synthetic test",
    },
  };
}

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function workset(
  circleId: string,
  items: Array<{
    caseId: string;
    circleId: string;
    assigneeName: string | null;
    claimedByCurrentActor: boolean;
    claimedAt: string | null;
  }> = [
    {
      caseId: "101",
      circleId,
      assigneeName: null,
      claimedByCurrentActor: false,
      claimedAt: null,
    },
  ]
) {
  return { circleId, limit: 50, hasMore: false, items };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ReviewHandoffsPanel", () => {
  it("keeps demo explicit and synthetic without loading or mutating source work", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      createElement(ReviewHandoffsPanel, {
        data: snapshot("demo"),
        circleId: "10",
      })
    );
    expect(screen.getByText("Synthetic demo")).toBeTruthy();
    expect(screen.getByText(/does not load, claim, or release/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /claim case/i })).toBeNull();
    expect(screen.queryByText(/resolve case/i)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads only the selected circle workset and posts a self-claim through adminDataFetch", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(workset("10")))
      .mockResolvedValueOnce(
        response({
          action: "claim",
          idempotent: false,
          item: {
            caseId: "101",
            circleId: "10",
            assigneeName: "Panel operator",
            claimedByCurrentActor: true,
            claimedAt: "2026-10-26T12:00:00.000Z",
          },
        })
      )
      .mockResolvedValueOnce(
        response(
          workset("10", [
            {
              caseId: "101",
              circleId: "10",
              assigneeName: "Panel operator",
              claimedByCurrentActor: true,
              claimedAt: "2026-10-26T12:00:00.000Z",
            },
          ])
        )
      );
    vi.stubGlobal("fetch", fetchMock);
    const onResolved = vi.fn();
    const user = userEvent.setup();
    render(
      createElement(ReviewHandoffsPanel, {
        data: snapshot("live"),
        circleId: "10",
        onResolved,
      })
    );

    await screen.findByText("Case #101");
    const [listPath, listInit] = fetchMock.mock.calls[0]!;
    expect(String(listPath)).toContain(
      "/api/admin/review-handoffs?circleId=10&limit=50"
    );
    expect(listInit?.credentials).toBe("include");
    expect(screen.queryByText(/Resolve case/i)).toBeNull();
    expect(screen.queryByText(/note/i)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Claim case" }));
    await screen.findByText("Claimed by you");
    expect(onResolved).toHaveBeenCalledOnce();
    const [mutationPath, mutationInit] = fetchMock.mock.calls[1]!;
    expect(mutationPath).toBe("/api/admin/review-handoffs");
    expect(mutationInit).toMatchObject({
      method: "POST",
      credentials: "include",
    });
    expect(mutationInit?.headers).toMatchObject({
      "Content-Type": "application/json",
      "x-circles-admin": "1",
    });
    expect(JSON.parse(String(mutationInit?.body))).toEqual({
      circleId: "10",
      caseId: "101",
      action: "claim",
    });
  });

  it("clears stale results when the selected circle changes before an earlier request resolves", async () => {
    let resolveFirst: ((value: Response) => void) | undefined;
    const first = new Promise<Response>(resolve => {
      resolveFirst = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => first)
      .mockResolvedValueOnce(
        response(
          workset("12", [
            {
              caseId: "202",
              circleId: "12",
              assigneeName: null,
              claimedByCurrentActor: false,
              claimedAt: null,
            },
          ])
        )
      );
    vi.stubGlobal("fetch", fetchMock);
    const view = render(
      createElement(ReviewHandoffsPanel, {
        data: snapshot("live", "operator-a"),
        circleId: "10",
      })
    );
    view.rerender(
      createElement(ReviewHandoffsPanel, {
        data: snapshot("live", "operator-a"),
        circleId: "12",
      })
    );
    await screen.findByText("Case #202");
    resolveFirst?.(response(workset("10")));
    await waitFor(() => expect(screen.queryByText("Case #101")).toBeNull());
    expect(screen.getByText("Case #202")).toBeTruthy();
  });

  it("clears the workset across an account change and surfaces only the safe API error", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(response(workset("10")))
      .mockResolvedValueOnce(
        response(
          {
            error:
              "Current source-circle owner or moderator authority is required",
          },
          403
        )
      );
    vi.stubGlobal("fetch", fetchMock);
    const view = render(
      createElement(ReviewHandoffsPanel, {
        data: snapshot("live", "operator-a"),
        circleId: "10",
      })
    );
    await screen.findByText("Case #101");
    view.rerender(
      createElement(ReviewHandoffsPanel, {
        data: snapshot("live", "operator-b"),
        circleId: "10",
      })
    );
    await screen.findByRole("alert");
    expect(screen.queryByText("Case #101")).toBeNull();
    expect(
      screen.getByText(/Current source-circle owner or moderator authority/i)
    ).toBeTruthy();
  });
});
