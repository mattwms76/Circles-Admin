// @vitest-environment jsdom
// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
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
import {
  savedViewsStorageKey,
  writeSavedViews,
} from "../../client/src/admin/saved-views";
import DataWorkspace from "../../client/src/pages/admin/DataWorkspace";

const view: SavedView = {
  id: "saved-circles",
  name: "Saved circles",
  table: "circles",
  q: "saved",
  scope: "",
  limit: 25,
};

const liveIdentity: SavedViewIdentity = {
  mode: "live",
  operatorId: "operator-one",
  role: "owner",
};

function liveWorkspace(): AdminSnapshot {
  const data = createDemo();
  data.actor = {
    ...data.actor,
    operatorId: liveIdentity.operatorId,
    role: liveIdentity.role,
  };
  data.connection = {
    mode: "live",
    ready: true,
    writesReady: false,
    message: "Test source connection",
  };
  return data;
}

function workspace(data: AdminSnapshot) {
  return createElement(DataWorkspace, { data, search: "" });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function liveSchema() {
  return {
    schema: "circles_app" as const,
    projectRef: MOBILE_SCHEMA.projectRef,
    checkedAt: "2026-10-26T00:00:00.000Z",
    capturedAt: MOBILE_SCHEMA.capturedAt,
    source: "live" as const,
    ready: true,
    sourceWritesReady: false,
    policies: TABLE_POLICIES,
    tableCount: MOBILE_SCHEMA.tables.length,
    diagnostics: { issues: [], truncated: false, guidance: [] },
  };
}

function page(name: string) {
  return {
    table: "circles" as const,
    fields: ["id", "name"],
    rows: [{ id: "circle-1", name }],
    total: 1,
    offset: 0,
    limit: 25,
    scope: "",
    notice: "One source row returned.",
  };
}

function aggregatePage() {
  return {
    table: "activityItems" as const,
    fields: ["kind", "total", "unread"],
    rows: [{ kind: "comment", total: 1, unread: 1 }],
    total: null,
    offset: 0,
    limit: 25,
    scope: "global",
    notice: "Aggregate only.",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(nextResolve => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function installLiveFetch(
  dataResponse: () => Promise<Response> | Response,
  schemaResponse: () => Promise<Response> | Response = () =>
    jsonResponse(liveSchema())
) {
  const fetchStub = vi.fn((path: string) => {
    if (path === "/api/admin/schema") return schemaResponse();
    if (path.startsWith("/api/admin/data?")) return dataResponse();
    throw new Error(`Unexpected fetch path: ${path}`);
  });
  vi.stubGlobal("fetch", fetchStub);
  return fetchStub;
}

function store(identity: SavedViewIdentity, savedView = view) {
  expect(writeSavedViews(identity, [savedView])).toMatchObject({ ok: true });
}

async function readyLoadButton() {
  const button = screen.getByRole("button", {
    name: "Load",
  }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  return button;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("saved-view live revalidation integration", () => {
  // This jsdom integration test regularly exceeds the 5s default when the
  // full suite runs in parallel, on main and feature branches alike; give it
  // headroom instead of a flaky gate.
  it("canonicalizes legacy searchable and aggregate queries before dispatch and rendering", async () => {
    const user = userEvent.setup();
    const fetchStub = installLiveFetch(() =>
      Promise.resolve(jsonResponse(page("Saved canonical circle")))
    );
    window.localStorage.setItem(
      savedViewsStorageKey(liveIdentity),
      JSON.stringify([{ ...view, q: " saved " }])
    );

    render(workspace(liveWorkspace()));
    await user.click(await readyLoadButton());
    await screen.findByText("Saved canonical circle");
    const searchableCall = fetchStub.mock.calls.find(([path]) =>
      String(path).startsWith("/api/admin/data?")
    );
    expect(
      new URL(
        String(searchableCall?.[0]),
        "https://admin.test"
      ).searchParams.get("q")
    ).toBe("saved");
    await screen.findByText(/Loaded “Saved circles”/);

    cleanup();
    window.localStorage.clear();
    const aggregateView: SavedView = {
      ...view,
      id: "saved-activity",
      name: "Saved activity",
      table: "activityItems",
      q: "   ",
    };
    const aggregateFetch = installLiveFetch(() =>
      Promise.resolve(jsonResponse(aggregatePage()))
    );
    window.localStorage.setItem(
      savedViewsStorageKey(liveIdentity),
      JSON.stringify([aggregateView])
    );
    render(workspace(liveWorkspace()));
    await user.click(await readyLoadButton());
    await screen.findByText("comment");
    const aggregateCall = aggregateFetch.mock.calls.find(([path]) =>
      String(path).startsWith("/api/admin/data?")
    );
    expect(
      new URL(
        String(aggregateCall?.[0]),
        "https://admin.test"
      ).searchParams.get("q")
    ).toBe("");
    await screen.findByText(/Loaded “Saved activity”/);
  }, 15000);

  it("waits for current live readiness and never dispatches a saved page when that status is unready", async () => {
    const user = userEvent.setup();
    const fetchStub = installLiveFetch(
      () => Promise.resolve(jsonResponse(page("must not load"))),
      () => Promise.resolve(jsonResponse({ ...liveSchema(), ready: false }))
    );
    store(liveIdentity);

    render(workspace(liveWorkspace()));
    const button = screen.getByRole("button", {
      name: "Load",
    }) as HTMLButtonElement;
    await waitFor(() => {
      expect(button.disabled).toBe(true);
      expect(
        document.getElementById(button.getAttribute("aria-describedby") ?? "")
          ?.textContent
      ).toContain("Live source readiness is unavailable");
    });
    await user.click(button);
    expect(
      fetchStub.mock.calls.some(([path]) =>
        String(path).startsWith("/api/admin/data?")
      )
    ).toBe(false);
    expect(screen.queryByText("must not load")).toBeNull();
  });

  it("waits for the post-reset live data response before reporting a saved view loaded", async () => {
    const user = userEvent.setup();
    const sourcePage = deferred<Response>();
    const fetchStub = installLiveFetch(() => sourcePage.promise);
    store(liveIdentity);

    render(workspace(liveWorkspace()));
    await user.click(await readyLoadButton());

    await waitFor(() => {
      expect(fetchStub).toHaveBeenCalledWith(
        expect.stringContaining("/api/admin/data?"),
        expect.any(Object)
      );
    });
    expect(screen.queryByText(/Loaded “Saved circles”/)).toBeNull();
    expect(screen.queryByText("Settled saved circle")).toBeNull();

    await act(async () => {
      sourcePage.resolve(jsonResponse(page("Settled saved circle")));
      await Promise.resolve();
    });

    await screen.findByText("Settled saved circle");
    await screen.findByText(/Loaded “Saved circles”/);
  });

  it("reports a 403 live revalidation failure without a contradictory loaded notice or rows", async () => {
    const user = userEvent.setup();
    installLiveFetch(() =>
      Promise.resolve(
        jsonResponse({ error: "Live source access was denied." }, 403)
      )
    );
    store(liveIdentity);

    render(workspace(liveWorkspace()));
    await user.click(await readyLoadButton());

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Live source access was denied.");
    expect(screen.queryByText(/Loaded “Saved circles”/)).toBeNull();
    expect(screen.queryByText("Settled saved circle")).toBeNull();
  });

  it("drops a pending response when operator, role, and mode change without stale rows or notice", async () => {
    const user = userEvent.setup();
    const sourcePage = deferred<Response>();
    const fetchStub = installLiveFetch(() => sourcePage.promise);
    const data = liveWorkspace();
    store(liveIdentity);

    const rendered = render(workspace(data));
    await user.click(await readyLoadButton());
    await waitFor(() => {
      expect(fetchStub).toHaveBeenCalledWith(
        expect.stringContaining("/api/admin/data?"),
        expect.any(Object)
      );
    });

    const changed: AdminSnapshot = {
      ...data,
      actor: {
        ...data.actor,
        operatorId: "operator-two",
        role: "analyst",
      },
      connection: {
        ...data.connection,
        mode: "demo",
        message: "Demo only",
      },
    };
    rendered.rerender(workspace(changed));

    await act(async () => {
      sourcePage.resolve(jsonResponse(page("Stale saved circle")));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByText(/No local saved views/)).toBeTruthy();
      expect(screen.queryByText("Stale saved circle")).toBeNull();
      expect(screen.queryByText(/Loaded “Saved circles”/)).toBeNull();
    });
  });

  it("restores a demo preference without making a source API request or claiming rows loaded", async () => {
    const user = userEvent.setup();
    const demoIdentity: SavedViewIdentity = { ...liveIdentity, mode: "demo" };
    const data = createDemo();
    data.actor = {
      ...data.actor,
      operatorId: demoIdentity.operatorId,
      role: demoIdentity.role,
    };
    const fetchStub = vi.fn(() => {
      throw new Error("Demo saved-view loading must not call the source API.");
    });
    vi.stubGlobal("fetch", fetchStub);
    store(demoIdentity);

    render(workspace(data));
    await user.click(screen.getByRole("button", { name: "Load" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("preference was restored");
    expect(alert.textContent).toContain("no live source API request was made");
    expect(fetchStub).not.toHaveBeenCalled();
    expect(screen.queryByText(/Loaded “Saved circles”/)).toBeNull();
  });
});
