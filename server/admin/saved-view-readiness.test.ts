// @vitest-environment jsdom
// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import type { AdminSnapshot } from "../../shared/admin";
import { MOBILE_SCHEMA } from "../../shared/parity";
import { TABLE_POLICIES } from "../../shared/parity-policy";
import type {
  SavedView,
  SavedViewIdentity,
} from "../../shared/enhancements/saved-views";
import { createDemo } from "../../client/src/admin/demo";
import { writeSavedViews } from "../../client/src/admin/saved-views";
import DataWorkspace from "../../client/src/pages/admin/DataWorkspace";

// Exercise DataWorkspace -> diagnostics -> SavedViewsPanel -> loadSavedView ->
// the real useDataWorkspace hook. Only fetch responses are synthetic; no hook,
// dispatch, permission or abort/sequence guard is mocked.
const identity: SavedViewIdentity = {
  mode: "live",
  operatorId: "readiness-operator",
  role: "owner",
};
const localView: SavedView = {
  id: "same-view-id",
  name: "Local readiness circles",
  table: "circles",
  q: "saved",
  scope: "",
  limit: 25,
};
const sharedView = {
  ...localView,
  name: "Shared readiness circles",
  shared: true,
  ownerOperatorId: "sharing-operator",
  ownerName: "Fixture operator",
  updatedAt: "2026-12-05T00:00:00.000Z",
};
type ViewKind = "local" | "shared";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function liveSchema() {
  return {
    schema: "circles_app",
    projectRef: MOBILE_SCHEMA.projectRef,
    checkedAt: "2026-12-05T00:00:00.000Z",
    capturedAt: MOBILE_SCHEMA.capturedAt,
    source: "live",
    ready: true,
    sourceWritesReady: false,
    policies: TABLE_POLICIES,
    tableCount: MOBILE_SCHEMA.tables.length,
    diagnostics: { issues: [], truncated: false, guidance: [] },
  };
}
function page(name: string) {
  return {
    table: "circles",
    fields: ["id", "name"],
    rows: [{ id: "synthetic-circle", name }],
    total: 1,
    offset: 0,
    limit: 25,
    scope: "",
    notice: "Synthetic source page.",
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(next => {
    resolve = next;
  });
  return { promise, resolve };
}
async function settle(
  held: ReturnType<typeof deferred<Response>>,
  response: Response
) {
  await act(async () => {
    held.resolve(response);
    await held.promise;
  });
}
function installFetch(
  dataResponse: () => Response | Promise<Response> = () =>
    jsonResponse(page("Fresh source circle")),
  schemaResponse: () => Response | Promise<Response> = () =>
    jsonResponse(liveSchema()),
  teamViews = [sharedView]
) {
  const dataRequests: {
    path: string;
    signal: AbortSignal | null | undefined;
  }[] = [];
  const fetchStub = vi.fn((path: string, options?: RequestInit) => {
    if (path === "/api/admin/schema") return schemaResponse();
    if (path === "/api/admin/saved-views")
      return jsonResponse({ views: teamViews });
    if (path.startsWith("/api/admin/data?")) {
      dataRequests.push({ path, signal: options?.signal });
      return dataResponse();
    }
    throw new Error("Unexpected synthetic fetch path.");
  });
  vi.stubGlobal("fetch", fetchStub);
  return { dataRequests, fetchStub };
}
function renderWorkspace(
  savedView = localView,
  actorIdentity = identity,
  props = {}
) {
  expect(writeSavedViews(actorIdentity, [savedView])).toMatchObject({
    ok: true,
  });
  const data: AdminSnapshot = createDemo();
  data.actor = {
    ...data.actor,
    operatorId: actorIdentity.operatorId,
    role: actorIdentity.role,
  };
  data.connection = {
    mode: actorIdentity.mode,
    ready: true,
    writesReady: false,
    message: "Synthetic source",
  };
  return render(createElement(DataWorkspace, { data, search: "", ...props }));
}
function loadButton(kind: ViewKind): HTMLButtonElement {
  const container =
    kind === "local"
      ? screen.getByRole("list", { name: "Saved local views" })
      : screen.getByRole("region", { name: "Team saved views" });
  return within(container).getByRole("button", {
    name: "Load",
  }) as HTMLButtonElement;
}
async function bothButtons() {
  await screen.findByText(sharedView.name);
  return [loadButton("local"), loadButton("shared")];
}
function description(button: HTMLButtonElement) {
  const id = button.getAttribute("aria-describedby");
  expect(id).not.toBeNull();
  const element = document.getElementById(id!);
  expect(element).not.toBeNull();
  return element!.textContent;
}
async function expectDisabled(reason: string) {
  const buttons = await bothButtons();
  await waitFor(() => {
    for (const button of buttons) {
      expect(button.disabled).toBe(true);
      expect(description(button)).toContain(reason);
    }
    // Even colliding local/shared IDs must describe their own reason element.
    expect(buttons[0].getAttribute("aria-describedby")).not.toBe(
      buttons[1].getAttribute("aria-describedby")
    );
  });
  return buttons;
}
async function expectEnabled() {
  const buttons = await bothButtons();
  await waitFor(() => {
    for (const button of buttons) {
      expect(button.disabled).toBe(false);
      expect(button.getAttribute("aria-describedby")).toBeNull();
    }
  });
}
async function tryBothDisabled(
  user: ReturnType<typeof userEvent.setup>,
  reason: string
) {
  for (const button of await expectDisabled(reason)) await user.click(button);
}
function loadedNotice(kind: ViewKind) {
  return `Loaded “${kind === "local" ? localView.name : sharedView.name}”`;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("wired saved-view source availability", { timeout: 15000 }, () => {
  it.each(["local", "shared"] as const)(
    "disables both controls during initial held readiness, then loads the %s view only after ready",
    async kind => {
      const user = userEvent.setup();
      const status = deferred<Response>();
      const { dataRequests } = installFetch(undefined, () => status.promise);
      renderWorkspace();
      await tryBothDisabled(user, "Checking live source readiness");
      expect(dataRequests).toHaveLength(0);
      expect(screen.queryByText(/Loaded “/)).toBeNull();
      await settle(status, jsonResponse(liveSchema()));
      await expectEnabled();
      await user.click(loadButton(kind));
      await screen.findByText("Fresh source circle");
      await screen.findByText(new RegExp(loadedNotice(kind)));
      expect(dataRequests).toHaveLength(1);
      const params = new URL(dataRequests[0].path, "https://synthetic.invalid")
        .searchParams;
      expect(params.get("q")).toBe("saved");
      expect(params.get("offset")).toBe("0");
    }
  );

  it.each([
    [
      "unready live schema",
      () => jsonResponse({ ...liveSchema(), ready: false }),
    ],
    [
      "captured metadata despite ready flag",
      () => jsonResponse({ ...liveSchema(), source: "captured" }),
    ],
    [
      "schema request failure",
      () =>
        jsonResponse({ error: "Synthetic source status unavailable." }, 503),
    ],
  ] as const)(
    "refuses both Load controls for %s and recovers only after a ready refresh",
    async (_label, unavailable) => {
      const user = userEvent.setup();
      let nextStatus = unavailable;
      const { dataRequests } = installFetch(undefined, () => nextStatus());
      renderWorkspace();
      await tryBothDisabled(user, "Live source readiness is unavailable");
      expect(dataRequests).toHaveLength(0);
      nextStatus = () => jsonResponse(liveSchema());
      await user.click(
        screen.getByRole("button", { name: "Refresh source status" })
      );
      await expectEnabled();
      expect(dataRequests).toHaveLength(0);
    }
  );

  it("disables both saved Load controls while an ordinary source browse is pending", async () => {
    const user = userEvent.setup();
    const sourcePage = deferred<Response>();
    const { dataRequests } = installFetch(() => sourcePage.promise);
    renderWorkspace();
    await expectEnabled();
    await user.click(screen.getByRole("button", { name: "Browse source" }));
    await waitFor(() => expect(dataRequests).toHaveLength(1));
    await tryBothDisabled(user, "A source load is pending");
    expect(dataRequests).toHaveLength(1);
    await settle(sourcePage, jsonResponse(page("Ordinary source circle")));
    await screen.findByText("Ordinary source circle");
    await expectEnabled();
    expect(screen.queryByText(/Loaded “/)).toBeNull();
  });

  it("keeps source policy narrowing authoritative for local and shared views", async () => {
    const user = userEvent.setup();
    const { dataRequests } = installFetch(undefined, () =>
      jsonResponse({
        ...liveSchema(),
        policies: {
          ...TABLE_POLICIES,
          circles: { ...TABLE_POLICIES.circles, readRoles: [] },
        },
      })
    );
    renderWorkspace();
    await tryBothDisabled(user, "Unavailable with the current role");
    expect(dataRequests).toHaveLength(0);
  });

  it("preserves static role refusal for local and shared protected directories", async () => {
    const user = userEvent.setup();
    const { dataRequests } = installFetch(undefined, undefined, [
      { ...sharedView, table: "profiles" },
    ]);
    renderWorkspace(
      { ...localView, table: "profiles" },
      { ...identity, role: "analyst" }
    );
    await screen.findByText("Local readiness circles");
    expect(screen.queryByText(sharedView.name)).toBeNull();
    const local = loadButton("local");
    expect(local.disabled).toBe(true);
    expect(description(local)).toContain("Unavailable with the current role");
    await user.click(local);
    expect(dataRequests).toHaveLength(0);
  });

  it("preserves the accepted-section draft guard without dispatching an out-of-section saved view", async () => {
    const user = userEvent.setup();
    const { dataRequests } = installFetch();
    renderWorkspace(localView, identity, {
      title: "Users",
      initialTable: "users",
    });
    await expectEnabled();
    await user.click(loadButton("local"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Open Data & schema"
    );
    expect(dataRequests).toHaveLength(0);
    expect(
      (
        screen.getByRole("searchbox", {
          name: "Search users",
        }) as HTMLInputElement
      ).value
    ).toBe("");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Users");
  });
});

describe(
  "wired saved-view refresh/abort settlement",
  { timeout: 15000 },
  () => {
    it.each(["local", "shared"] as const)(
      "refuses both controls while refresh is held after a %s dispatch, even after the aborted page settles",
      async kind => {
        const user = userEvent.setup();
        const sourcePage = deferred<Response>();
        const status = deferred<Response>();
        let schemaCalls = 0;
        let pageCalls = 0;
        const { dataRequests } = installFetch(
          () =>
            ++pageCalls === 1
              ? sourcePage.promise
              : jsonResponse(page("Fresh after held refresh")),
          () =>
            ++schemaCalls === 1 ? jsonResponse(liveSchema()) : status.promise
        );
        renderWorkspace();
        await expectEnabled();
        await user.click(loadButton(kind));
        await waitFor(() => expect(dataRequests).toHaveLength(1));
        await tryBothDisabled(user, "A source load is pending");
        await user.click(
          screen.getByRole("button", { name: "Refresh source status" })
        );
        expect(dataRequests[0].signal?.aborted).toBe(true);
        await tryBothDisabled(user, "Checking live source readiness");
        // Deliberately ignore abort in the transport fixture, then resolve it late.
        await settle(
          sourcePage,
          jsonResponse(page("Stale while refresh held"))
        );
        await screen.findByRole("alert");
        await tryBothDisabled(user, "Checking live source readiness");
        expect(dataRequests).toHaveLength(1);
        expect(screen.queryByText("Stale while refresh held")).toBeNull();
        expect(screen.queryByText(/Loaded “/)).toBeNull();
        await settle(status, jsonResponse(liveSchema()));
        await expectEnabled();
        expect(dataRequests).toHaveLength(1);
        await user.click(loadButton(kind));
        await screen.findByText("Fresh after held refresh");
        await screen.findByText(new RegExp(loadedNotice(kind)));
        expect(dataRequests).toHaveLength(2);
      }
    );

    it.each(["local", "shared"] as const)(
      "rejects stale %s completion when held refresh becomes unready, then permits an explicit return-to-ready retry",
      async kind => {
        const user = userEvent.setup();
        const sourcePage = deferred<Response>();
        const status = deferred<Response>();
        let schemaCalls = 0;
        let pageCalls = 0;
        const { dataRequests } = installFetch(
          () =>
            ++pageCalls === 1
              ? sourcePage.promise
              : jsonResponse(page("Fresh after unready refresh")),
          () =>
            ++schemaCalls === 1
              ? jsonResponse(liveSchema())
              : schemaCalls === 2
                ? status.promise
                : jsonResponse(liveSchema())
        );
        renderWorkspace();
        await expectEnabled();
        await user.click(loadButton(kind));
        await waitFor(() => expect(dataRequests).toHaveLength(1));
        await user.click(
          screen.getByRole("button", { name: "Refresh source status" })
        );
        expect(dataRequests[0].signal?.aborted).toBe(true);
        await tryBothDisabled(user, "Checking live source readiness");
        await settle(status, jsonResponse({ ...liveSchema(), ready: false }));
        await tryBothDisabled(user, "Live source readiness is unavailable");
        await settle(
          sourcePage,
          jsonResponse(page("Stale after unready refresh"))
        );
        await screen.findByRole("alert");
        await tryBothDisabled(user, "Live source readiness is unavailable");
        expect(dataRequests).toHaveLength(1);
        expect(screen.queryByText("Stale after unready refresh")).toBeNull();
        expect(screen.queryByText(/Loaded “/)).toBeNull();
        await user.click(
          screen.getByRole("button", { name: "Refresh source status" })
        );
        await expectEnabled();
        expect(dataRequests).toHaveLength(1);
        await user.click(loadButton(kind));
        await screen.findByText("Fresh after unready refresh");
        await screen.findByText(new RegExp(loadedNotice(kind)));
        expect(dataRequests).toHaveLength(2);
      }
    );

    it.each(["local", "shared"] as const)(
      "keeps both controls pending when refresh returns ready before the aborted %s promise settles",
      async kind => {
        const user = userEvent.setup();
        const sourcePage = deferred<Response>();
        const status = deferred<Response>();
        let schemaCalls = 0;
        const { dataRequests } = installFetch(
          () => sourcePage.promise,
          () =>
            ++schemaCalls === 1 ? jsonResponse(liveSchema()) : status.promise
        );
        renderWorkspace();
        await expectEnabled();
        await user.click(loadButton(kind));
        await waitFor(() => expect(dataRequests).toHaveLength(1));
        await user.click(
          screen.getByRole("button", { name: "Refresh source status" })
        );
        expect(dataRequests[0].signal?.aborted).toBe(true);
        await expectDisabled("Checking live source readiness");
        await settle(status, jsonResponse(liveSchema()));
        await tryBothDisabled(user, "A source load is pending");
        expect(dataRequests).toHaveLength(1);
        await settle(sourcePage, jsonResponse(page("Stale before settlement")));
        await screen.findByRole("alert");
        await expectEnabled();
        expect(screen.queryByText("Stale before settlement")).toBeNull();
        expect(screen.queryByText(/Loaded “/)).toBeNull();
        expect(dataRequests).toHaveLength(1);
      }
    );
  }
);
