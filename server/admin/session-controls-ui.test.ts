// @vitest-environment jsdom
// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SessionControls from "../../client/src/admin/SessionControls";

const liveData = {
  actor: {
    id: "operator-source-id",
    name: "Synthetic Owner",
    role: "owner" as const,
  },
  connection: {
    mode: "live" as const,
    ready: true,
    writesReady: true,
    message: "Connected",
  },
};

const demoData = {
  actor: { id: "demo-operator", name: "Demo Operator", role: "owner" as const },
  connection: {
    mode: "demo" as const,
    ready: false,
    writesReady: false,
    message: "Synthetic",
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("SessionControls", () => {
  it("loads bounded team posture, explicitly confirms, and posts an empty self-only revocation request", async () => {
    const calls: Array<[RequestInfo | URL, RequestInit | undefined]> = [];
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push([input, init]);
        if (init?.method === "POST") {
          expect(input).toBe("/api/admin/sessions/revoke-others");
          expect(init.body).toBe("{}");
          expect(init.headers).toEqual({
            "Content-Type": "application/json",
            "x-circles-admin": "1",
          });
          expect(init.credentials).toBe("include");
          return json({
            revokedSessionCount: 2,
            currentSessionPreserved: true,
          });
        }
        expect(input).toBe("/api/admin/sessions?team=1");
        return json({
          self: {
            currentSessionExpiresAt: "2099-01-01T00:00:00.000Z",
            otherActiveSessionCount: 2,
            currentSessionPreserved: true,
          },
          team: {
            operators: [
              {
                operatorName: "Provisioned teammate",
                role: "admin",
                activeSessionCount: 1,
                nextSessionExpiryAt: "2099-01-02T00:00:00.000Z",
              },
            ],
          },
        });
      }
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(createElement(SessionControls, { data: liveData, team: true }));

    expect(await screen.findByText("Provisioned teammate")).toBeTruthy();
    expect(screen.getByText("Other active sessions")).toBeTruthy();
    await user.click(
      screen.getByRole("button", { name: "Revoke other sessions" })
    );
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(
      screen.getByText(/Your current session will remain active/)
    ).toBeTruthy();

    const dialog = screen.getByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Revoke other sessions" })
    );

    await waitFor(() =>
      expect(
        screen.getByText(
          "Revoked 2 other sessions. Your current session remains active."
        )
      ).toBeTruthy()
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(
      JSON.stringify(screen.getByRole("region").textContent)
    ).not.toContain("fingerprint");
  });

  it("is explicit and inert in the synthetic demo rather than claiming live provider proof", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    render(createElement(SessionControls, { data: demoData }));

    expect(screen.getByText(/Demo posture is synthetic/)).toBeTruthy();
    expect(
      screen.getByText(/does not load, prove, or revoke provider/)
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Revoke other sessions" })
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
