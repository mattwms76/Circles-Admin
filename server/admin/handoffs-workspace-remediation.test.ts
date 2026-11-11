// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { StrictMode, createElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createDemo } from "../../client/src/admin/demo";
import { ReviewHandoffsPanel } from "../../client/src/admin/ReviewHandoffsPanel";
import { useDataWorkspace } from "../../client/src/admin/useData";
import DataWorkspace, {
  isPrivateColumn,
} from "../../client/src/pages/admin/DataWorkspace";
import {
  MOBILE_SCHEMA,
  type DataPage,
  type TablePolicy,
} from "../../shared/parity";
import { TABLE_POLICIES } from "../../shared/parity-policy";

function live(operatorId = "synthetic-operator") {
  const data = createDemo();
  data.actor = { ...data.actor, operatorId, role: "moderator" };
  data.connection = {
    mode: "live",
    ready: true,
    writesReady: false,
    message: "Synthetic local test",
  };
  return data;
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
function workset(circleId = "10", caseId = "101", claimed = false) {
  return {
    circleId,
    limit: 50,
    hasMore: false,
    items: [
      {
        circleId,
        caseId,
        assigneeName: claimed ? "Synthetic operator" : null,
        claimedByCurrentActor: claimed,
        claimedAt: claimed ? "2026-11-11T00:00:00Z" : null,
      },
    ],
  };
}
function schema(policies = TABLE_POLICIES) {
  return {
    schema: "circles_app",
    projectRef: MOBILE_SCHEMA.projectRef,
    source: "live",
    checkedAt: "2026-11-11T00:00:00Z",
    capturedAt: MOBILE_SCHEMA.capturedAt,
    ready: true,
    sourceWritesReady: false,
    policies,
    tableCount: 27,
    diagnostics: { issues: [], truncated: false, guidance: [] },
  };
}
function sourcePage(
  table: DataPage["table"] = "moderationCases",
  scope = "10",
  label = "fresh source"
) {
  return {
    table,
    fields: ["id", "circleId", "status"],
    rows: [{ id: label, circleId: scope, status: "open" }],
    total: 1,
    offset: 0,
    limit: 25,
    scope,
    notice: "Synthetic source projection",
  };
}
function panel(circleId = "10", onResolved = vi.fn()) {
  return createElement(ReviewHandoffsPanel, {
    data: live(),
    circleId,
    onResolved,
  });
}
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("handoff mounted/generation and freshness contracts", () => {
  it.each(["success", "error"])(
    "ignores late %s from a keyed old-circle POST without cancelling the new-circle GET",
    async outcome => {
      const post = deferred<Response>();
      const newPage = deferred<Response>();
      let newPageSignal: AbortSignal | undefined;
      const fetchMock = vi.fn((path: string, init?: RequestInit) => {
        if (path === "/api/admin/schema")
          return Promise.resolve(json(schema()));
        if (path === "/api/admin/review-handoffs" && init?.method === "POST")
          return post.promise;
        if (path.startsWith("/api/admin/review-handoffs?")) {
          const circle = new URL(
            path,
            "https://synthetic.test"
          ).searchParams.get("circleId")!;
          return Promise.resolve(
            json(workset(circle, circle === "10" ? "101" : "202"))
          );
        }
        if (path.startsWith("/api/admin/data?")) {
          const circle = new URL(
            path,
            "https://synthetic.test"
          ).searchParams.get("scope");
          expect(circle).toBe("12");
          newPageSignal = init?.signal as AbortSignal;
          return newPage.promise; // Intentionally ignores abort.
        }
        throw new Error("Unexpected local fixture route");
      });
      vi.stubGlobal("fetch", fetchMock);
      const user = userEvent.setup();
      render(
        createElement(DataWorkspace, {
          data: live(),
          search: "",
          initialTable: "moderationCases",
          title: "Moderation",
        })
      );
      const scope = screen.getByRole("textbox", { name: "Circle ID required" });
      await user.type(scope, "10");
      await screen.findByText("Case #101");
      await user.click(screen.getByRole("button", { name: "Claim case" }));
      const postInit = fetchMock.mock.calls.find(
        ([path]) => path === "/api/admin/review-handoffs"
      )![1];
      await user.clear(scope);
      await user.type(scope, "12");
      await screen.findByText("Case #202");
      await user.click(screen.getByRole("button", { name: "Browse source" }));
      await waitFor(() => expect(newPageSignal).toBeDefined());
      expect(postInit?.signal?.aborted).toBe(true);
      const callsBefore = fetchMock.mock.calls.length;
      await act(async () => {
        if (outcome === "success")
          post.resolve(
            json({
              action: "claim",
              item: workset().items[0],
              idempotent: false,
            })
          );
        else post.reject(new Error("old-circle failure"));
      });
      expect(newPageSignal?.aborted).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(callsBefore);
      expect(screen.queryByText("old-circle failure")).toBeNull();
      await act(async () =>
        newPage.resolve(
          json(sourcePage("moderationCases", "12", "new-circle-projection"))
        )
      );
      await screen.findByText("new-circle-projection");
      expect(screen.queryByText("Case #101")).toBeNull();
    }
  );

  it("does not call the originating parent callback after panel unmount despite an abort-ignoring POST", async () => {
    const post = deferred<Response>();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(workset()))
      .mockReturnValueOnce(post.promise);
    vi.stubGlobal("fetch", fetchMock);
    const onResolved = vi.fn();
    const view = render(panel("10", onResolved));
    await screen.findByText("Case #101");
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Claim case" }));
    view.unmount();
    await act(async () =>
      post.resolve(
        json({ action: "claim", idempotent: false, item: workset().items[0] })
      )
    );
    expect(onResolved).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rechecks mounted generation after an asynchronous parent refresh before reading the workset", async () => {
    const parent = deferred<void>();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(workset()))
      .mockResolvedValueOnce(
        json({ action: "claim", item: workset().items[0] })
      );
    vi.stubGlobal("fetch", fetchMock);
    const onResolved = vi.fn(() => parent.promise);
    const view = render(panel("10", onResolved));
    await screen.findByText("Case #101");
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Claim case" }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => parent.resolve());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["success", "403"])(
    "uses latest GET generation in Strict Mode, ignoring stale %s",
    async outcome => {
      const oldRead = deferred<Response>();
      const fetchMock = vi
        .fn()
        .mockReturnValueOnce(oldRead.promise)
        .mockResolvedValueOnce(json(workset("10", "202")));
      vi.stubGlobal("fetch", fetchMock);
      render(createElement(StrictMode, null, panel()));
      await screen.findByText("Case #202");
      await act(async () =>
        oldRead.resolve(
          outcome === "success"
            ? json(workset())
            : json({ error: "stale forbidden" }, 403)
        )
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(screen.queryByText("Case #101")).toBeNull();
      expect(screen.queryByText("stale forbidden")).toBeNull();
      expect(screen.getByText("Case #202")).toBeTruthy();
      expect(
        (
          screen.getByRole("button", {
            name: "Claim case",
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false);
    }
  );

  it.each([401, 403])(
    "clears protected rows on GET %s and resumes only after an explicit fresh read",
    async status => {
      const reload = deferred<Response>();
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(json(workset()))
        .mockReturnValueOnce(reload.promise)
        .mockResolvedValueOnce(json(workset("10", "202")));
      vi.stubGlobal("fetch", fetchMock);
      const user = userEvent.setup();
      render(panel());
      await screen.findByText("Case #101");
      await user.click(screen.getByRole("button", { name: "Refresh workset" }));
      expect(screen.queryByText("Case #101")).toBeNull();
      expect(screen.queryByRole("button", { name: "Claim case" })).toBeNull();
      await act(async () =>
        reload.resolve(json({ error: "Current authority unavailable" }, status))
      );
      await screen.findByRole("alert");
      expect(screen.queryByText("Case #101")).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      await user.click(screen.getByRole("button", { name: "Retry workset" }));
      await screen.findByText("Case #202");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(3);
    }
  );

  it.each([401, 403, 500])(
    "makes POST %s uncertainty non-actionable without automatically retrying the change",
    async status => {
      const update = deferred<Response>();
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(json(workset()))
        .mockReturnValueOnce(update.promise)
        .mockResolvedValueOnce(json(workset("10", "202", true)));
      vi.stubGlobal("fetch", fetchMock);
      const user = userEvent.setup();
      const onResolved = vi.fn();
      render(panel("10", onResolved));
      await screen.findByText("Case #101");
      await user.click(screen.getByRole("button", { name: "Claim case" }));
      expect(screen.queryByText("Case #101")).toBeNull();
      expect(screen.queryByRole("button", { name: "Claim case" })).toBeNull();
      expect(
        (
          screen.getByRole("button", {
            name: "Refresh workset",
          }) as HTMLButtonElement
        ).disabled
      ).toBe(true);
      await act(async () =>
        update.resolve(json({ error: "Change not confirmed" }, status))
      );
      await screen.findByRole("alert");
      expect(
        screen.getByText(/A failed change may still have completed/)
      ).toBeTruthy();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(onResolved).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: "Retry workset" }));
      await screen.findByText("Claimed by you");
      expect(
        fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")
      ).toHaveLength(1);
      expect(
        (
          screen.getByRole("button", {
            name: "Release claim",
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false);
    }
  );

  it.each(["success", "403"])(
    "orders overlapping same-scope GETs and drops stale %s",
    async outcome => {
      const oldRead = deferred<Response>();
      const currentRead = deferred<Response>();
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(json({ error: "Initial unavailable" }, 503))
        .mockReturnValueOnce(oldRead.promise)
        .mockReturnValueOnce(currentRead.promise);
      vi.stubGlobal("fetch", fetchMock);
      render(panel());
      await screen.findByRole("alert");
      const refresh = screen.getByRole("button", { name: "Refresh workset" });
      const retry = screen.getByRole("button", { name: "Retry workset" });
      act(() => {
        fireEvent.click(refresh);
        fireEvent.click(retry);
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      await act(async () => currentRead.resolve(json(workset("10", "202"))));
      await screen.findByText("Case #202");
      await act(async () =>
        oldRead.resolve(
          outcome === "success"
            ? json(workset())
            : json({ error: "stale same-scope denied" }, 403)
        )
      );
      expect(screen.queryByText("Case #101")).toBeNull();
      expect(screen.queryByText("stale same-scope denied")).toBeNull();
      expect(screen.getByText("Case #202")).toBeTruthy();
    }
  );

  it("rejects a successful response for a foreign circle instead of rendering its protected rows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(json(workset("12", "foreign")))
    );
    render(panel());
    await screen.findByRole("alert");
    expect(screen.queryByText("Case #foreign")).toBeNull();
    expect(screen.queryByRole("button", { name: "Claim case" })).toBeNull();
  });
});

describe("useData originating scope and read ordering", () => {
  it("rejects an old callback before it can cancel the current GET, including an A-to-B-to-A scope return", async () => {
    const pending = deferred<Response>();
    let currentSignal: AbortSignal | undefined;
    const fetchMock = vi.fn((path: string, init?: RequestInit) => {
      if (path === "/api/admin/schema") return Promise.resolve(json(schema()));
      currentSignal = init?.signal as AbortSignal;
      return pending.promise;
    });
    vi.stubGlobal("fetch", fetchMock);
    const hook = renderHook(
      ({ scopeKey }) =>
        useDataWorkspace({
          mode: "live",
          actorId: "synthetic:moderator",
          scopeKey,
        }),
      { initialProps: { scopeKey: "A" } }
    );
    await waitFor(() => expect(hook.result.current.schemaState).toBe("ready"));
    const oldRequest = hook.result.current.requestPage;
    hook.rerender({ scopeKey: "B" });
    hook.rerender({ scopeKey: "A" });
    let result!: Promise<DataPage | undefined>;
    const request = {
      table: "moderationCases" as const,
      q: "",
      scope: "12",
      offset: 0,
      limit: 25,
    };
    act(() => {
      result = hook.result.current.requestPage(request);
    });
    await act(async () => {
      await expect(
        oldRequest({ ...request, scope: "10" }, { throwOnError: true })
      ).rejects.toThrow(/no longer current/);
    });
    expect(currentSignal?.aborted).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => {
      pending.resolve(json(sourcePage("moderationCases", "12")));
      await result;
    });
    expect(hook.result.current.page?.scope).toBe("12");
    expect(hook.result.current.pageState).toBe("ready");
  });

  it.each(["success", "403"])(
    "does not adopt a stale GET %s over the latest page",
    async outcome => {
      const stale = deferred<Response>();
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(json(schema()))
        .mockReturnValueOnce(stale.promise)
        .mockResolvedValueOnce(
          json(sourcePage("moderationCases", "12", "latest"))
        );
      vi.stubGlobal("fetch", fetchMock);
      const hook = renderHook(() =>
        useDataWorkspace({ mode: "live", actorId: "synthetic:moderator" })
      );
      await waitFor(() =>
        expect(hook.result.current.schemaState).toBe("ready")
      );
      const request = {
        table: "moderationCases" as const,
        q: "",
        scope: "10",
        offset: 0,
        limit: 25,
      };
      let old!: Promise<DataPage | undefined>;
      act(() => {
        old = hook.result.current.requestPage(request);
      });
      await act(async () => {
        await hook.result.current.requestPage({ ...request, scope: "12" });
      });
      await act(async () => {
        stale.resolve(
          outcome === "success"
            ? json(sourcePage())
            : json({ error: "old denied" }, 403)
        );
        await old;
      });
      expect(hook.result.current.page?.rows[0]?.id).toBe("latest");
      expect(hook.result.current.pageState).toBe("ready");
      expect(hook.result.current.pageError).toBe("");
    }
  );

  it("clears an existing page during reload and leaves cancellation as a safe retryable error, not a hung loading state", async () => {
    const pending = deferred<Response>();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(json(schema()))
        .mockResolvedValueOnce(json(sourcePage()))
        .mockReturnValueOnce(pending.promise)
    );
    const hook = renderHook(() =>
      useDataWorkspace({ mode: "live", actorId: "synthetic:moderator" })
    );
    await waitFor(() => expect(hook.result.current.schemaState).toBe("ready"));
    const request = {
      table: "moderationCases" as const,
      q: "",
      scope: "10",
      offset: 0,
      limit: 25,
    };
    await act(async () => {
      await hook.result.current.requestPage(request);
    });
    expect(hook.result.current.page).not.toBeNull();
    let reload!: Promise<DataPage | undefined>;
    act(() => {
      reload = hook.result.current.requestPage(request, { throwOnError: true });
    });
    expect(hook.result.current.page).toBeNull();
    await act(async () => {
      pending.reject(new DOMException("Cancelled", "AbortError"));
      await expect(reload).rejects.toThrow(/no longer current/);
    });
    expect(hook.result.current.page).toBeNull();
    expect(hook.result.current.pageState).toBe("error");
    expect(hook.result.current.pageError).toContain(
      "Reload before using source rows"
    );
  });

  it.each([401, 403])(
    "clears a previously ready protected page on current GET %s",
    async status => {
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValueOnce(json(schema()))
          .mockResolvedValueOnce(json(sourcePage()))
          .mockResolvedValueOnce(
            json({ error: "Current read authority unavailable" }, status)
          )
      );
      const hook = renderHook(() =>
        useDataWorkspace({ mode: "live", actorId: "synthetic:moderator" })
      );
      await waitFor(() =>
        expect(hook.result.current.schemaState).toBe("ready")
      );
      const request = {
        table: "moderationCases" as const,
        q: "",
        scope: "10",
        offset: 0,
        limit: 25,
      };
      await act(async () => {
        await hook.result.current.requestPage(request);
      });
      expect(hook.result.current.page).not.toBeNull();
      await act(async () => {
        await hook.result.current.requestPage(request);
      });
      expect(hook.result.current.page).toBeNull();
      expect(hook.result.current.pageState).toBe("error");
      expect(hook.result.current.pageError).toBe(
        "Current read authority unavailable"
      );
    }
  );

  it("prevents stale identity refresh and unmounted page callbacks from starting any requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(schema()));
    vi.stubGlobal("fetch", fetchMock);
    const hook = renderHook(
      ({ actorId }) => useDataWorkspace({ mode: "live", actorId }),
      { initialProps: { actorId: "operator-a:owner" } }
    );
    await waitFor(() => expect(hook.result.current.schemaState).toBe("ready"));
    const oldRefresh = hook.result.current.refreshSchema;
    hook.rerender({ actorId: "operator-b:analyst" });
    await waitFor(() => expect(hook.result.current.schemaState).toBe("ready"));
    const pageCallback = hook.result.current.requestPage;
    const before = fetchMock.mock.calls.length;
    await act(async () => oldRefresh());
    expect(fetchMock).toHaveBeenCalledTimes(before);
    hook.unmount();
    await expect(
      pageCallback(
        { table: "circles", q: "", scope: "", limit: 25, offset: 0 },
        { throwOnError: true }
      )
    ).rejects.toThrow(/no longer current/);
    expect(fetchMock).toHaveBeenCalledTimes(before);
  });
});

describe("rendered approved socialUploads aggregate route and sink", () => {
  it("dispatches the actual source route and renders independent approved summary values without raw fields/actions/CSV", async () => {
    // Independent fixture constants, not computed from the production classifier.
    const body = {
      table: "socialUploads",
      fields: [
        "mimeType",
        "total",
        "bytes",
        "claimed",
        "storageKey",
        "url",
        "userId",
      ],
      rows: [
        {
          mimeType: "image/jpeg",
          total: 7,
          bytes: "123456",
          claimed: 2,
          storageKey: "private-object-725",
          url: "https://private.test/locator",
          userId: "private-user-943",
        },
        {
          mimeType: "https://private.test/hidden-locator",
          total: 9,
          bytes: 1,
          claimed: 1,
        },
        {
          mimeType: "video/mp4",
          total: { storageKey: "nested-private-object" },
          bytes: 4,
          claimed: 1,
        },
      ],
      total: null,
      offset: 0,
      limit: 25,
      scope: "global",
      notice: "Aggregate operational health only.",
    };
    const fetchMock = vi.fn((path: string) =>
      path === "/api/admin/schema"
        ? Promise.resolve(json(schema()))
        : Promise.resolve(json(body))
    );
    vi.stubGlobal("fetch", fetchMock);
    render(
      createElement(DataWorkspace, {
        data: { ...live(), actor: { ...live().actor, role: "analyst" } },
        search: "ignored",
        initialTable: "socialUploads",
        title: "Upload health",
      })
    );
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: "Load aggregates",
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Load aggregates" }));
    const grid = await screen.findByLabelText(
      "socialUploads aggregate results"
    );
    expect(within(grid).getByText("image/jpeg")).toBeTruthy();
    expect(within(grid).getByText("7")).toBeTruthy();
    expect(within(grid).getByText("123456")).toBeTruthy();
    expect(within(grid).getByText("2")).toBeTruthy();
    expect(within(grid).getAllByRole("definition")).toHaveLength(4);
    expect(grid.textContent).not.toMatch(
      /private-object|private-user|private\.test|nested-private|video\/mp4/
    );
    expect(within(grid).queryByText("Storage Key")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /View socialUploads record/ })
    ).toBeNull();
    expect(
      (screen.getByRole("button", { name: /Export CSV/ }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    const [path] = fetchMock.mock.calls.find(([path]) =>
      path.startsWith("/api/admin/data?")
    )!;
    const params = new URL(path, "https://synthetic.test").searchParams;
    expect(Object.fromEntries(params)).toEqual({
      table: "socialUploads",
      q: "",
      offset: "0",
      limit: "25",
      scope: "",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      path,
      expect.objectContaining({
        credentials: "include",
        signal: expect.any(AbortSignal),
      })
    );
  });

  it.each(["raw", "extra-field"])(
    "keeps an unapproved %s socialUploads policy fail-closed",
    async kind => {
      const policy: TablePolicy =
        kind === "raw"
          ? { ...TABLE_POLICIES.socialUploads, classification: "directory" }
          : {
              ...TABLE_POLICIES.socialUploads,
              fields: ["mimeType", "total", "bytes", "claimed", "storageKey"],
            };
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          json(schema({ ...TABLE_POLICIES, socialUploads: policy }))
        );
      vi.stubGlobal("fetch", fetchMock);
      render(
        createElement(DataWorkspace, {
          data: live(),
          search: "",
          initialTable: "socialUploads",
          title: "Upload health",
        })
      );
      await screen.findByText("Raw rows protected");
      const button = screen.getByRole("button", {
        name: kind === "raw" ? "Browse source" : "Load aggregates",
      }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(isPrivateColumn("socialUploads", "storageKey", policy)).toBe(true);
    }
  );
});
