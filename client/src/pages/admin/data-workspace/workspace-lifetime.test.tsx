// Author: Grok
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { NativeAction, NativeResult } from "@shared/parity";
import { MOBILE_SCHEMA } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { createDemo } from "@/admin/demo";
import DataWorkspace from "../DataWorkspace";

vi.mock("@/admin/SavedViewsPanel", () => ({ default: () => null }));
vi.mock("@/admin/ReviewHandoffsPanel", () => ({
  ReviewHandoffsPanel: () => null,
}));
vi.mock("@/admin/useAdmin", () => ({ authHeaders: () => ({}) }));
const { nativeSend, sourceOverride, sourceSnapshot } = vi.hoisted(() => ({
  sourceOverride: {
    current: null as Partial<
      ReturnType<typeof import("@/admin/useData").useDataWorkspace>
    > | null,
  },
  sourceSnapshot: {
    current: null as ReturnType<
      typeof import("@/admin/useData").useDataWorkspace
    > | null,
  },
  nativeSend:
    vi.fn<
      (
        action: NativeAction,
        requestId: string,
        signal?: AbortSignal
      ) => Promise<NativeResult>
    >(),
}));
// Keep the real source hook and real native editor. Only the mutation seam is
// deliberately non-cooperative: it can settle after abort, proving the parent
// generation fences independently of the hook's own cancellation protections.
vi.mock("@/admin/useData", async importOriginal => {
  const actual = await importOriginal<typeof import("@/admin/useData")>();
  return {
    ...actual,
    useDataWorkspace: (
      options: Parameters<typeof actual.useDataWorkspace>[0]
    ) => {
      const workspace = actual.useDataWorkspace(options);
      sourceSnapshot.current = workspace;
      return {
        ...workspace,
        ...sourceOverride.current,
        runNativeAction: nativeSend,
      };
    },
  };
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
function deferred() {
  let resolve!: (result: NativeResult) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<NativeResult>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function result(): NativeResult {
  return {
    action: "stream.forceEnd",
    targetId: "4",
    sourceApplied: true,
    requestId: "synthetic",
    idempotent: false,
  };
}
function install(strict = false) {
  const data = createDemo();
  data.actor.operatorId = "synthetic-operator";
  data.connection.mode = "live";
  let writesReady = true;
  let readsReady = true;
  let policies = TABLE_POLICIES;
  let schemaFailure = false;
  let rowStatus = "live";
  let foreignScope = false;
  let holdSchema: Promise<Response> | null = null;
  const fetch = vi.fn(async (url: string) => {
    if (url === "/api/admin/schema") {
      if (holdSchema) return holdSchema;
      if (schemaFailure)
        return json({ error: "Synthetic source status denial" }, 403);
      return json({
        schema: "circles_app",
        projectRef: MOBILE_SCHEMA.projectRef,
        capturedAt: MOBILE_SCHEMA.capturedAt,
        checkedAt: "2026-12-05T00:00:00Z",
        source: "live",
        ready: readsReady,
        sourceWritesReady: writesReady,
        policies,
        tableCount: MOBILE_SCHEMA.tables.length,
      });
    }
    if (url.startsWith("/api/admin/data?")) {
      const params = new URL(url, "https://synthetic.test").searchParams;
      const table = params.get("table") as keyof typeof TABLE_POLICIES;
      return json({
        table,
        fields: TABLE_POLICIES[table].fields,
        rows:
          table === "streams"
            ? [
                {
                  id: foreignScope ? 5 : 4,
                  title: "Synthetic live stream",
                  circleId: 12,
                  status: rowStatus,
                },
              ]
            : [],
        scope: params.get("scope") || "global",
        offset: Number(params.get("offset")),
        limit: Number(params.get("limit")),
        total: table === "streams" ? 1 : 0,
        notice: "Synthetic authorized projection",
      });
    }
    throw new Error(`Unexpected network: ${url}`);
  });
  vi.stubGlobal("fetch", fetch);
  const view = (snapshot = data, table: "streams" | "users" = "streams") => {
    const workspace = (
      <DataWorkspace
        data={snapshot}
        search=""
        title="Live"
        initialTable={table}
        autoLoad
      />
    );
    return strict ? (
      <React.StrictMode>{workspace}</React.StrictMode>
    ) : (
      workspace
    );
  };
  const mounted = render(view());
  return {
    ...mounted,
    data,
    view,
    fetch,
    changeAuthority: (boundary: "writes" | "reads" | "policy" | "error") => {
      writesReady = boundary !== "writes";
      readsReady = boundary !== "reads";
      schemaFailure = boundary === "error";
      policies =
        boundary === "policy"
          ? {
              ...TABLE_POLICIES,
              streams: { ...TABLE_POLICIES.streams, nativeActions: [] },
            }
          : TABLE_POLICIES;
    },
    restoreAuthority: () => {
      writesReady = readsReady = true;
      schemaFailure = false;
      policies = TABLE_POLICIES;
    },
    endRow: () => {
      rowStatus = "ended";
    },
    foreignScope: () => {
      foreignScope = true;
    },
    holdSchema: (promise: Promise<Response>) => {
      holdSchema = promise;
    },
    schemaResponse: () =>
      json({
        schema: "circles_app",
        source: "live",
        ready: true,
        sourceWritesReady: true,
        policies: TABLE_POLICIES,
      }),
  };
}
async function openDraft(
  user: ReturnType<typeof userEvent.setup>,
  reason = "Meaningful synthetic reason"
) {
  await screen.findByText("Synthetic live stream");
  await user.click(screen.getByRole("button", { name: "Force end stream" }));
  await user.click(
    screen.getByRole("button", { name: "Review source action" })
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: "Reason for this action" }),
    { target: { value: reason } }
  );
}
function refreshSource() {
  fireEvent.click(
    screen.getByRole("button", { name: "Refresh source status", hidden: true })
  );
}
async function loadCurrentPage(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Load live" })
        .disabled
    ).toBe(false)
  );
  await user.click(screen.getByRole("button", { name: "Load live" }));
  await screen.findByText("Synthetic live stream");
}
async function returnToA() {
  fireEvent.change(
    screen.getByRole("searchbox", {
      name: "Search live streams",
      hidden: true,
    }),
    { target: { value: "other" } }
  );
  await screen.findByText("Synthetic live stream");
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search live streams" }),
    { target: { value: "" } }
  );
  await screen.findByText("Synthetic live stream");
}
function noStaleResult() {
  expect(
    screen.queryByText(/Source action stream.forceEnd applied/)
  ).toBeNull();
  expect(screen.queryByText(/Late synthetic rejection/)).toBeNull();
  expect(screen.queryByText(/No automatic retry was sent/)).toBeNull();
}
beforeEach(() => {
  nativeSend.mockReset();
  sourceOverride.current = null;
  sourceSnapshot.current = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("INT-02 inverse acceptance: current source authority owns draft lifetime", () => {
  it.each([
    "writes",
    "reads",
    "policy",
    "page-loading",
    "page-error",
    "safe-row",
  ] as const)(
    "gates and permanently discards on direct current %s invalidation without a refresh-button event",
    async boundary => {
      const seam = install();
      const user = userEvent.setup();
      await openDraft(user);
      const current = sourceSnapshot.current!;
      if (boundary === "writes")
        sourceOverride.current = {
          schema: { ...current.schema, sourceWritesReady: false },
        };
      if (boundary === "reads")
        sourceOverride.current = {
          schema: { ...current.schema, ready: false },
        };
      if (boundary === "policy")
        sourceOverride.current = {
          schema: {
            ...current.schema,
            policies: {
              ...current.schema.policies,
              streams: {
                ...current.schema.policies.streams,
                nativeActions: [],
              },
            },
          },
        };
      if (boundary === "page-loading")
        sourceOverride.current = { pageState: "loading" };
      if (boundary === "page-error")
        sourceOverride.current = {
          pageState: "error",
          pageError: "Synthetic current read denial",
        };
      if (boundary === "safe-row")
        sourceOverride.current = {
          page: {
            ...current.page!,
            rows: [
              {
                id: 4,
                title: "Synthetic live stream",
                circleId: 12,
                status: "ended",
              },
            ],
          },
        };
      seam.rerender(seam.view());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.queryByRole("textbox", { name: "Reason for this action" })
      ).toBeNull();
      sourceOverride.current = null;
      seam.rerender(seam.view());
      await screen.findByText("Synthetic live stream");
      expect(screen.queryByRole("dialog")).toBeNull();
      await openDraft(user, "");
      expect(
        screen.getByRole<HTMLTextAreaElement>("textbox", {
          name: "Reason for this action",
        }).value
      ).toBe("");
      expect(nativeSend).not.toHaveBeenCalled();
    }
  );

  it.each(["writes", "reads", "policy", "error"] as const)(
    "permanently discards final review on %s loss, with no restoration resurrection",
    async boundary => {
      const seam = install();
      const user = userEvent.setup();
      await openDraft(user);
      seam.changeAuthority(boundary);
      refreshSource();
      await waitFor(() =>
        expect(
          seam.fetch.mock.calls.filter(([url]) => url === "/api/admin/schema")
        ).toHaveLength(2)
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(
        screen.queryByRole("textbox", { name: "Reason for this action" })
      ).toBeNull();
      expect(screen.queryByText("Meaningful synthetic reason")).toBeNull();
      seam.restoreAuthority();
      await waitFor(() =>
        expect(
          screen.getByRole<HTMLButtonElement>("button", {
            name: "Refresh source status",
          }).disabled
        ).toBe(false)
      );
      refreshSource();
      await loadCurrentPage(user);
      expect(screen.queryByRole("dialog")).toBeNull();
      await openDraft(user, "");
      expect(
        screen.getByRole<HTMLTextAreaElement>("textbox", {
          name: "Reason for this action",
        }).value
      ).toBe("");
      await user.click(
        screen.getByRole("button", { name: "Force end stream" })
      );
      expect(screen.getByRole("alert").textContent).toContain("Enter a reason");
      expect(nativeSend).not.toHaveBeenCalled();
    }
  );

  it("discards record detail on page/status invalidation and never automatically reopens it", async () => {
    const seam = install();
    const user = userEvent.setup();
    await screen.findByText("Synthetic live stream");
    await user.click(screen.getByRole("button", { name: "View stream" }));
    expect(screen.getByRole("dialog", { name: "Live record" })).toBeTruthy();
    refreshSource();
    expect(screen.queryByRole("dialog")).toBeNull();
    await loadCurrentPage(user);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(seam.fetch).toHaveBeenCalled();
  });

  it.each(["role", "account", "mode"] as const)(
    "discards authority-bound review across %s removal and restoration",
    async boundary => {
      const seam = install();
      const user = userEvent.setup();
      await openDraft(user);
      const next = {
        ...seam.data,
        actor: { ...seam.data.actor },
        connection: { ...seam.data.connection },
      };
      if (boundary === "role") next.actor.role = "analyst";
      if (boundary === "account")
        next.actor.operatorId = "other-synthetic-operator";
      if (boundary === "mode") next.connection.mode = "demo";
      seam.rerender(seam.view(next));
      expect(screen.queryByRole("dialog")).toBeNull();
      seam.rerender(seam.view(seam.data));
      await screen.findByText("Synthetic live stream");
      expect(screen.queryByRole("dialog")).toBeNull();
      await openDraft(user, "");
      expect(
        screen.getByRole<HTMLTextAreaElement>("textbox", {
          name: "Reason for this action",
        }).value
      ).toBe("");
    }
  );

  it("requires a newly settled eligible safe row in the exact current scope", async () => {
    const seam = install();
    const user = userEvent.setup();
    await openDraft(user);
    seam.endRow();
    fireEvent.click(
      screen.getByRole("button", { name: "Load live", hidden: true })
    );
    await screen.findByText("ended");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Force end stream",
      }).disabled
    ).toBe(true);
    seam.foreignScope();
    fireEvent.change(
      screen.getByRole("textbox", { name: /Stream ID \(exact optional/ }),
      { target: { value: "4" } }
    );
    await user.click(screen.getByRole("button", { name: "Load live" }));
    await screen.findByText("Scoped records unavailable");
    expect(screen.queryByText("Synthetic live stream")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(nativeSend).not.toHaveBeenCalled();
  });
});

describe("INT-03 inverse acceptance: monotonic action ownership", () => {
  it.each(["writes", "reads", "policy"] as const)(
    "aborts pending intent on direct %s revocation and cannot resurrect it after authority returns",
    async boundary => {
      const seam = install();
      const pending = deferred();
      nativeSend.mockReturnValueOnce(pending.promise);
      const user = userEvent.setup();
      await openDraft(user);
      await user.click(
        screen.getByRole("button", { name: "Force end stream" })
      );
      const signal = nativeSend.mock.calls[0][2];
      const current = sourceSnapshot.current!;
      sourceOverride.current = {
        schema: {
          ...current.schema,
          ready: boundary !== "reads",
          sourceWritesReady: boundary !== "writes",
          policies:
            boundary === "policy"
              ? {
                  ...current.schema.policies,
                  streams: {
                    ...current.schema.policies.streams,
                    nativeActions: [],
                  },
                }
              : current.schema.policies,
        },
      };
      seam.rerender(seam.view());
      expect(signal?.aborted).toBe(true);
      expect(screen.queryByRole("dialog")).toBeNull();
      sourceOverride.current = null;
      seam.rerender(seam.view());
      await screen.findByText("Synthetic live stream");
      expect(screen.queryByRole("dialog")).toBeNull();
      await openDraft(user, "New authority review");
      await act(async () => pending.resolve(result()));
      expect(
        screen.getByRole<HTMLTextAreaElement>("textbox", {
          name: "Reason for this action",
        }).value
      ).toBe("New authority review");
      noStaleResult();
      expect(nativeSend).toHaveBeenCalledOnce();
    }
  );

  it("does not enqueue an old post-action page refresh after A -> B -> A during a delayed schema refresh", async () => {
    const seam = install();
    const pending = deferred();
    nativeSend.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    await openDraft(user);
    await user.click(screen.getByRole("button", { name: "Force end stream" }));
    let finishSchema!: (response: Response) => void;
    seam.holdSchema(
      new Promise<Response>(resolve => {
        finishSchema = resolve;
      })
    );
    await act(async () => pending.resolve(result()));
    await screen.findByText("Checking source status");
    const before = seam.fetch.mock.calls.filter(([url]) =>
      url.startsWith("/api/admin/data?")
    ).length;
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search live streams" }),
      { target: { value: "other" } }
    );
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search live streams" }),
      { target: { value: "" } }
    );
    await act(async () => finishSchema(seam.schemaResponse()));
    await screen.findByText("Synthetic live stream");
    expect(
      seam.fetch.mock.calls.filter(([url]) =>
        url.startsWith("/api/admin/data?")
      )
    ).toHaveLength(before + 1);
    noStaleResult();
    await openDraft(user, "After current read");
    expect(
      screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: "Reason for this action",
      }).value
    ).toBe("After current read");
  });

  it.each(["success", "error"] as const)(
    "ignores late %s after A -> B -> A without closing or reporting into a newer final review",
    async outcome => {
      const seam = install();
      const old = deferred();
      nativeSend.mockReturnValueOnce(old.promise);
      const user = userEvent.setup();
      await openDraft(user);
      await user.click(
        screen.getByRole("button", { name: "Force end stream" })
      );
      expect(nativeSend).toHaveBeenCalledOnce();
      const signal = nativeSend.mock.calls[0][2];
      expect(signal).toBeInstanceOf(AbortSignal);
      await returnToA();
      expect(signal?.aborted).toBe(true);
      await openDraft(user, "Newer synthetic reason");
      const schemaCalls = seam.fetch.mock.calls.filter(
        ([url]) => url === "/api/admin/schema"
      ).length;
      const pageCalls = seam.fetch.mock.calls.filter(([url]) =>
        url.startsWith("/api/admin/data?")
      ).length;
      await act(async () => {
        if (outcome === "success") old.resolve(result());
        else old.reject(new Error("Late synthetic rejection"));
      });
      expect(
        screen.getByRole("dialog", { name: "Confirm force end stream?" })
      ).toBeTruthy();
      expect(
        screen.getByRole<HTMLTextAreaElement>("textbox", {
          name: "Reason for this action",
        }).value
      ).toBe("Newer synthetic reason");
      noStaleResult();
      expect(
        seam.fetch.mock.calls.filter(([url]) => url === "/api/admin/schema")
      ).toHaveLength(schemaCalls);
      expect(
        seam.fetch.mock.calls.filter(([url]) =>
          url.startsWith("/api/admin/data?")
        )
      ).toHaveLength(pageCalls);
    }
  );

  it.each(["success", "error"] as const)(
    "old %s/finally cannot release newer pending state, duplicate send, or dismiss its editor",
    async outcome => {
      install();
      const old = deferred();
      const newer = deferred();
      nativeSend
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(newer.promise);
      const user = userEvent.setup();
      await openDraft(user);
      await user.click(
        screen.getByRole("button", { name: "Force end stream" })
      );
      await returnToA();
      await openDraft(user, "Newer pending reason");
      await user.click(
        screen.getByRole("button", { name: "Force end stream" })
      );
      const newerSignal = nativeSend.mock.calls[1][2];
      await act(async () => {
        if (outcome === "success") old.resolve(result());
        else old.reject(new Error("Late synthetic rejection"));
      });
      expect(
        screen.getByRole<HTMLButtonElement>("button", {
          name: "Force end stream",
        }).disabled
      ).toBe(true);
      expect(
        screen.getByRole<HTMLButtonElement>("button", {
          name: "Return to edit",
        }).disabled
      ).toBe(true);
      await user.keyboard("{Escape}");
      expect(
        screen.getByRole("dialog", { name: "Confirm force end stream?" })
      ).toBeTruthy();
      expect(
        screen
          .getAllByRole<HTMLButtonElement>("button", {
            name: "Force end stream",
            hidden: true,
          })
          .every(button => button.disabled)
      ).toBe(true);
      expect(newerSignal?.aborted).toBe(false);
      expect(nativeSend).toHaveBeenCalledTimes(2);
      noStaleResult();
      await act(async () =>
        newer.reject(new Error("Current synthetic refusal"))
      );
      expect(
        screen.getByRole<HTMLTextAreaElement>("textbox", {
          name: "Reason for this action",
        }).value
      ).toBe("Newer pending reason");
    }
  );

  it.each([
    "query",
    "scope",
    "limit",
    "table",
    "writes",
    "policy",
    "account",
    "mode",
    "role",
    "unmount",
  ] as const)(
    "revokes its owned source-operation signal on %s invalidation",
    async boundary => {
      const seam = install();
      const pending = deferred();
      nativeSend.mockReturnValueOnce(pending.promise);
      const user = userEvent.setup();
      await openDraft(user);
      await user.click(
        screen.getByRole("button", { name: "Force end stream" })
      );
      const signal = nativeSend.mock.calls[0][2];
      if (boundary === "query")
        fireEvent.change(
          screen.getByRole("searchbox", {
            name: "Search live streams",
            hidden: true,
          }),
          { target: { value: "different" } }
        );
      else if (boundary === "scope")
        fireEvent.change(
          screen.getByRole("textbox", {
            name: /Stream ID \(exact optional/,
            hidden: true,
          }),
          { target: { value: "4" } }
        );
      else if (boundary === "limit")
        fireEvent.change(
          screen.getByRole("spinbutton", { name: "Rows", hidden: true }),
          { target: { value: "10" } }
        );
      else if (boundary === "table")
        seam.rerender(seam.view(seam.data, "users"));
      else if (boundary === "writes" || boundary === "policy") {
        seam.changeAuthority(boundary);
        refreshSource();
      } else if (boundary === "unmount") seam.unmount();
      else {
        const next = {
          ...seam.data,
          actor: { ...seam.data.actor },
          connection: { ...seam.data.connection },
        };
        if (boundary === "account")
          next.actor.operatorId = "other-synthetic-operator";
        if (boundary === "mode") next.connection.mode = "demo";
        if (boundary === "role") next.actor.role = "analyst";
        seam.rerender(seam.view(next));
      }
      await waitFor(() => expect(signal?.aborted).toBe(true));
      expect(screen.queryByRole("dialog")).toBeNull();
      await act(async () => pending.resolve(result()));
      noStaleResult();
      expect(nativeSend).toHaveBeenCalledOnce();
    }
  );

  it("keeps a current StrictMode pending review mounted, blocks dismissal/duplicate send, and refreshes after success", async () => {
    const seam = install(true);
    const pending = deferred();
    nativeSend.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    await openDraft(user);
    await user.click(screen.getByRole("button", { name: "Force end stream" }));
    await user.keyboard("{Escape}");
    expect(
      screen.getByRole("dialog", { name: "Confirm force end stream?" })
    ).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Force end stream",
      }).disabled
    ).toBe(true);
    expect(nativeSend).toHaveBeenCalledOnce();
    expect(nativeSend.mock.calls[0][2]?.aborted).toBe(false);
    const pagesBefore = seam.fetch.mock.calls.filter(([url]) =>
      url.startsWith("/api/admin/data?")
    ).length;
    await act(async () => pending.resolve(result()));
    await waitFor(() =>
      expect(
        seam.fetch.mock.calls.filter(([url]) =>
          url.startsWith("/api/admin/data?")
        ).length
      ).toBeGreaterThan(pagesBefore)
    );
    await screen.findByText("Synthetic live stream");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByText(/Source action stream.forceEnd applied to 4/)
    ).toBeTruthy();
  });
});
