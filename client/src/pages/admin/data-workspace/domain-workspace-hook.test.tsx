// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useDataWorkspace, type DataRequest } from "@/admin/useData";
import { MOBILE_SCHEMA, type DataPage } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
const request: DataRequest = {
  table: "users",
  q: "",
  offset: 0,
  limit: 25,
  scope: "",
};
function page(extra: Partial<DataPage> = {}): DataPage {
  return {
    table: "users",
    fields: ["id", "name"],
    rows: [{ id: 1, name: "Synthetic person" }],
    total: null,
    offset: 0,
    limit: 25,
    scope: "global",
    notice: "Synthetic response",
    nextCursor: "opaque-cursor",
    ...extra,
  };
}
function installFetch(loadPage: () => Response | Promise<Response>) {
  const fetch = vi.fn((url: string) => {
    if (url === "/api/admin/schema")
      return Promise.resolve(
        json({
          schema: "circles_app",
          source: "live",
          ready: true,
          sourceWritesReady: true,
          policies: TABLE_POLICIES,
          projectRef: MOBILE_SCHEMA.projectRef,
          capturedAt: MOBILE_SCHEMA.capturedAt,
          checkedAt: "2026-12-05T00:00:00Z",
          tableCount: MOBILE_SCHEMA.tables.length,
          diagnostics: { issues: [] },
        })
      );
    if (url.startsWith("/api/admin/data?")) return Promise.resolve(loadPage());
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
afterEach(() => vi.unstubAllGlobals());

describe("source data hook cursor lifetime", () => {
  it("sends continuation and empty starting cursors with zero offset and clears on reset/schema refresh", async () => {
    const fetch = installFetch(() => json(page()));
    const { result } = renderHook(() =>
      useDataWorkspace({ mode: "live", actorId: "synthetic:owner" })
    );
    await waitFor(() => expect(result.current.schemaState).toBe("ready"));
    await act(async () => {
      await result.current.requestPage({
        ...request,
        offset: 25,
        cursor: "opaque-cursor",
      });
    });
    expect(result.current.lastCursor).toBe("opaque-cursor");
    const path = fetch.mock.calls.find(([url]) =>
      url.startsWith("/api/admin/data?")
    )![0];
    expect(
      new URL(path, "https://synthetic.test").searchParams.get("offset")
    ).toBe("0");
    await act(async () => {
      await result.current.requestPage({ ...request, offset: 25, cursor: "" });
    });
    const last = fetch.mock.calls
      .filter(([url]) => url.startsWith("/api/admin/data?"))
      .at(-1)![0];
    expect(
      new URL(last, "https://synthetic.test").searchParams.get("cursor")
    ).toBe("");
    act(() => result.current.clearPage());
    expect(result.current.lastCursor).toBeNull();
    expect(result.current.page).toBeNull();
    await act(async () => {
      await result.current.requestPage(request);
    });
    expect(result.current.lastCursor).toBe("opaque-cursor");
    await act(async () => {
      await result.current.refreshSchema();
    });
    expect(result.current.lastCursor).toBeNull();
    expect(result.current.page).toBeNull();
  });

  it("clears cursor on errors, exhaustion, and offset-only/table transitions", async () => {
    let response: Response = json(page());
    installFetch(() => response);
    const { result } = renderHook(() =>
      useDataWorkspace({ mode: "live", actorId: "synthetic:owner" })
    );
    await waitFor(() => expect(result.current.schemaState).toBe("ready"));
    await act(async () => {
      await result.current.requestPage(request);
    });
    response = json({ error: "Synthetic denial" }, 403);
    await act(async () => {
      await result.current.requestPage({ ...request, scope: "12" });
    });
    expect(result.current.pageState).toBe("error");
    expect(result.current.lastCursor).toBeNull();
    response = json(page({ nextCursor: null }));
    await act(async () => {
      await result.current.requestPage(request);
    });
    expect(result.current.lastCursor).toBeNull();
    response = json(page({ table: "circles", nextCursor: "must-not-be-used" }));
    await act(async () => {
      await result.current.requestPage({ ...request, table: "circles" });
    });
    expect(result.current.lastCursor).toBeNull();
    response = json(page({ nextCursor: undefined }));
    await act(async () => {
      await result.current.requestPage(request);
    });
    expect(result.current.lastCursor).toBeNull();
  });

  it("discards a delayed response on clearPage without leaving a continuation", async () => {
    let resolve!: (value: Response) => void;
    installFetch(
      () =>
        new Promise<Response>(done => {
          resolve = done;
        })
    );
    const { result } = renderHook(() =>
      useDataWorkspace({ mode: "live", actorId: "synthetic:owner" })
    );
    await waitFor(() => expect(result.current.schemaState).toBe("ready"));
    let pending!: ReturnType<typeof result.current.requestPage>;
    act(() => {
      pending = result.current.requestPage(request);
    });
    expect(result.current.pageState).toBe("loading");
    act(() => result.current.clearPage());
    await act(async () => {
      resolve(json(page()));
      await pending;
    });
    expect(result.current.page).toBeNull();
    expect(result.current.lastCursor).toBeNull();
    expect(result.current.pageState).toBe("idle");
  });

  it.each([
    { mode: "live" as const, actorId: "other:owner" },
    { mode: "live" as const, actorId: "synthetic:analyst" },
    { mode: "demo" as const, actorId: "synthetic:owner" },
  ])(
    "fences cached and delayed records on identity switch to $mode/$actorId",
    async next => {
      let resolve!: (value: Response) => void;
      let delayed = false;
      installFetch(() =>
        delayed
          ? new Promise<Response>(done => {
              resolve = done;
            })
          : json(page())
      );
      const { result, rerender } = renderHook(
        props => useDataWorkspace(props),
        {
          initialProps: {
            mode: "live" as "live" | "demo",
            actorId: "synthetic:owner",
          },
        }
      );
      await waitFor(() => expect(result.current.schemaState).toBe("ready"));
      await act(async () => {
        await result.current.requestPage(request);
      });
      expect(result.current.lastCursor).toBe("opaque-cursor");
      delayed = true;
      let pending!: ReturnType<typeof result.current.requestPage>;
      act(() => {
        pending = result.current.requestPage({
          ...request,
          cursor: "opaque-cursor",
        });
      });
      rerender(next);
      expect(result.current.page).toBeNull();
      expect(result.current.lastCursor).toBeNull();
      await act(async () => {
        resolve(json(page({ rows: [{ id: 99, name: "Old identity" }] })));
        await pending;
      });
      expect(result.current.page).toBeNull();
      expect(result.current.lastCursor).toBeNull();
    }
  );
});
