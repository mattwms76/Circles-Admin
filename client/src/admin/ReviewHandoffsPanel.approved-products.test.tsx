// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { AdminSnapshot } from "@shared/admin";
import { ReviewHandoffsPanel, handoffOriginLabel } from "./ReviewHandoffsPanel";
function snapshot(operatorId = "operator-a"): AdminSnapshot {
  return {
    actor: {
      id: operatorId,
      operatorId,
      name: "Synthetic reviewer",
      role: "moderator",
    },
    users: [],
    circles: [],
    posts: [],
    reports: [],
    streams: [],
    team: [],
    audit: [],
    analytics: [],
    totals: null,
    settings: {
      appName: "Circles",
      supportEmail: "fixture@example.invalid",
      description: "",
      registrationsOpen: true,
      circleCreationEnabled: true,
      liveStreamingEnabled: true,
      maintenanceMode: false,
      maxUploadMb: 20,
      reportThreshold: 3,
    },
    connection: {
      mode: "live",
      ready: true,
      writesReady: true,
      message: "Synthetic fixture",
    },
  };
}
function response(origin: unknown, caseId = "101") {
  return new Response(
    JSON.stringify({
      circleId: "10",
      limit: 50,
      hasMore: false,
      items: [
        {
          caseId,
          circleId: "10",
          assigneeName: "Synthetic reviewer",
          claimedByCurrentActor: true,
          claimedAt: "2026-12-05T12:00:00.000Z",
          claimOrigin: origin,
        },
      ],
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("approved assignment origins (rendered synthetic HTTP transport)", () => {
  it.each([
    ["assigned", "Assigned work"],
    ["self", "Self-claimed work"],
    ["legacy", "Legacy handoff (origin not reconstructed)"],
    [null, "Unassigned"],
    [undefined, "Origin unavailable"],
    [false, "Origin unavailable"],
    ["other", "Origin unavailable"],
  ])("labels %j explicitly as %s", (origin, label) =>
    expect(handoffOriginLabel(origin)).toBe(label)
  );
  it.each([
    ["assigned", "Assigned work"],
    ["self", "Self-claimed work"],
    ["legacy", "Legacy handoff (origin not reconstructed)"],
    ["unknown", "Origin unavailable"],
  ])(
    "renders %s origin without inferring it from an assignee or timestamp",
    async (origin, label) => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(origin)));
      render(<ReviewHandoffsPanel data={snapshot()} circleId="10" />);
      await screen.findByText("Case #101");
      expect(screen.getByText(label)).toBeTruthy();
      expect(screen.getByText(/assigned work survives logout/i)).toBeTruthy();
    }
  );
  it("does not let a late previous-account assigned response become the current account's workset", async () => {
    let resolveOld!: (value: Response) => void;
    const old = new Promise<Response>(resolve => {
      resolveOld = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockReturnValueOnce(old)
        .mockResolvedValueOnce(response("self", "202"))
    );
    const view = render(
      <ReviewHandoffsPanel data={snapshot()} circleId="10" />
    );
    view.rerender(
      <ReviewHandoffsPanel data={snapshot("operator-b")} circleId="10" />
    );
    await screen.findByText("Case #202");
    resolveOld(response("assigned"));
    await waitFor(() => expect(screen.queryByText("Case #101")).toBeNull());
    expect(screen.getByText("Self-claimed work")).toBeTruthy();
    expect(screen.queryByText("Assigned work")).toBeNull();
  });
});
