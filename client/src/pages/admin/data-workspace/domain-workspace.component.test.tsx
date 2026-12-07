// Author: Grok
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AdminSnapshot } from "@shared/admin";
import { MOBILE_SCHEMA, type DataPage, type MobileTable } from "@shared/parity";
import { TABLE_POLICIES } from "@shared/parity-policy";
import { createDemo } from "@/admin/demo";
import DataWorkspace from "../DataWorkspace";

// These tests exercise the real data hook and workspace with synthetic API
// responses. Saved-view and handoff networks have their own integration suites.
vi.mock("@/admin/SavedViewsPanel", () => ({ default: () => null }));
vi.mock("@/admin/ReviewHandoffsPanel", () => ({
  ReviewHandoffsPanel: () => null,
}));
vi.mock("./native-action-editor", () => ({
  NativeActionEditor: ({ open, scope }: { open: boolean; scope: string }) =>
    open ? <div data-testid="action-draft">Draft for scope {scope}</div> : null,
}));

function snapshot(
  role: AdminSnapshot["actor"]["role"] = "owner"
): AdminSnapshot {
  const data = createDemo();
  return {
    ...data,
    actor: { ...data.actor, role, operatorId: "synthetic-operator" },
    connection: {
      ...data.connection,
      mode: "live",
      ready: true,
      writesReady: false,
    },
  };
}
function schema(writesReady = true) {
  return {
    schema: "circles_app",
    projectRef: MOBILE_SCHEMA.projectRef,
    capturedAt: MOBILE_SCHEMA.capturedAt,
    checkedAt: "2026-12-05T00:00:00Z",
    source: "live",
    ready: true,
    sourceWritesReady: writesReady,
    policies: TABLE_POLICIES,
    tableCount: MOBILE_SCHEMA.tables.length,
    diagnostics: { issues: [], truncated: false, guidance: [] },
  };
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function sourcePage(
  table: MobileTable,
  params: URLSearchParams,
  rows: DataPage["rows"],
  extra: Partial<DataPage> = {}
): DataPage {
  return {
    table,
    fields: TABLE_POLICIES[table].fields,
    rows,
    scope: params.get("scope") || "global",
    offset: Number(params.get("offset")),
    limit: Number(params.get("limit")),
    total: rows.length,
    notice: "Synthetic authorized projection",
    ...extra,
  };
}
function installFetch(
  response: (params: URLSearchParams) => Response | Promise<Response>,
  writesReady = true
) {
  const mock = vi.fn((url: string) => {
    if (url === "/api/admin/schema")
      return Promise.resolve(json(schema(writesReady)));
    if (url.startsWith("/api/admin/data?"))
      return Promise.resolve(
        response(new URL(url, "https://synthetic.test").searchParams)
      );
    throw new Error(`Unexpected network: ${url}`);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
function view(
  table: MobileTable,
  data = snapshot(),
  autoLoad = true,
  search = ""
) {
  const titles: Partial<Record<MobileTable, string>> = {
    users: "Users",
    circles: "Circles",
    posts: "Content",
    moderationCases: "Reports",
    streams: "Live",
  };
  return (
    <DataWorkspace
      data={data}
      search={search}
      title={titles[table]}
      initialTable={table}
      autoLoad={autoLoad}
    />
  );
}
function calls(mock: ReturnType<typeof installFetch>) {
  return mock.mock.calls
    .filter(([url]) => url.startsWith("/api/admin/data?"))
    .map(([url]) => new URL(url, "https://synthetic.test").searchParams);
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
  window.localStorage.clear();
});

describe("domain workspaces with controlled source responses", () => {
  it.each([
    [
      "users",
      "Search users",
      { id: 1, profileName: "Synthetic user", suspended: null },
      "Synthetic user",
    ],
    [
      "circles",
      "Search circles",
      { id: 2, name: "Synthetic circle", privacy: "public" },
      "Synthetic circle",
    ],
    [
      "posts",
      "Search content",
      { id: 3, text: "Synthetic content", takenDown: null },
      "Synthetic content",
    ],
    [
      "streams",
      "Search live streams",
      { id: 4, title: "Synthetic stream", status: "ended" },
      "Synthetic stream",
    ],
  ] as const)(
    "presents %s using its domain rather than raw schema",
    async (table, label, row, identity) => {
      installFetch(params =>
        json(
          sourcePage(table, params, [
            {
              ...row,
              sessionFingerprint: "MUST NOT RENDER",
              privateMessage: "MUST NOT RENDER",
            },
          ])
        )
      );
      render(view(table));
      await screen.findByText(identity);
      expect(screen.getByRole("searchbox", { name: label })).toBeTruthy();
      expect(screen.queryByText("SELECTED TABLE METADATA")).toBeNull();
      expect(screen.queryByText("SOURCE EXPLORER")).toBeNull();
      expect(screen.queryByText("MUST NOT RENDER")).toBeNull();
      expect(
        screen
          .getByRole("link", { name: "Data & schema diagnostics" })
          .getAttribute("href")
      ).toBe("/data");
    }
  );

  it("requires Reports circle scope, uses real case-status language and renders no reporter identity", async () => {
    const user = userEvent.setup();
    const fetch = installFetch(params =>
      json(
        sourcePage("moderationCases", params, [
          {
            id: 30,
            circleId: 12,
            postId: 20,
            status: "open",
            reportCount: 1,
            reasons: ["Synthetic reason"],
            subject: "DO NOT DISCLOSE",
            reporterId: 99,
          },
        ])
      )
    );
    render(view("moderationCases"));
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Load reports" })
          .disabled
      ).toBe(true)
    );
    expect(calls(fetch)).toHaveLength(0);
    expect(
      screen
        .getByRole("searchbox", { name: "Filter case status" })
        .getAttribute("placeholder")
    ).toBe("open, kept, or removed");
    await user.type(
      screen.getByRole("textbox", { name: /Circle ID \(exact required/ }),
      "12"
    );
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", { name: "Load reports" })
    );
    await screen.findByText("case 30");
    expect(calls(fetch).at(-1)?.get("scope")).toBe("12");
    expect(screen.queryByText("DO NOT DISCLOSE")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Find a circle" }).getAttribute("href")
    ).toBe("/circles");
  });

  it("clears directory rows and verifies the exact circle before offering home controls", async () => {
    const user = userEvent.setup();
    const fetch = installFetch(params =>
      json(
        sourcePage(
          "circles",
          params,
          [
            {
              id: 12,
              name: "Synthetic public circle",
              ...(params.get("scope")
                ? {
                    welcomeMessage: "Permitted welcome",
                    rules: [],
                    pinnedPostId: null,
                  }
                : {}),
            },
          ],
          params.get("scope")
            ? {
                fields: [
                  "id",
                  "name",
                  "welcomeMessage",
                  "rules",
                  "pinnedPostId",
                ],
              }
            : {}
        )
      )
    );
    render(view("circles", snapshot("moderator")));
    await screen.findByText("Synthetic public circle");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Edit circle home",
      }).disabled
    ).toBe(true);
    expect(
      screen.getByText(
        /Edit circle home requires an exact authorized circle read/
      )
    ).toBeTruthy();
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", { name: "Use circle ID" })
    );
    await waitFor(() => expect(calls(fetch).at(-1)?.get("scope")).toBe("12"));
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", {
          name: "Edit circle home",
        }).disabled
      ).toBe(false)
    );
    expect(
      screen
        .getByRole("link", { name: "Find a post to pin" })
        .getAttribute("href")
    ).toBe("/content?scope=12");
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Edit circle home",
      })
    );
    expect(screen.getByTestId("action-draft")).toBeTruthy();
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", { name: "View circle" })
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Circle ID \(exact optional/), {
      target: { value: "13" },
    });
    await waitFor(() =>
      expect(screen.queryByTestId("action-draft")).toBeNull()
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Permitted welcome")).toBeNull();
  });

  it("shows separate action-specific role and readiness reasons", async () => {
    installFetch(params =>
      json(
        sourcePage("streams", params, [
          { id: 4, title: "Synthetic stream", status: "live" },
        ])
      )
    );
    const rendered = render(view("streams", snapshot("analyst")));
    await screen.findByText("Synthetic stream");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Force end stream",
      }).disabled
    ).toBe(true);
    expect(
      screen.getByText(
        /Force end stream is not permitted for your current console role/
      )
    ).toBeTruthy();
    rendered.unmount();
    installFetch(
      params =>
        json(
          sourcePage("streams", params, [
            { id: 4, title: "Synthetic stream", status: "live" },
          ])
        ),
      false
    );
    render(view("streams"));
    await screen.findByText("Synthetic stream");
    expect(
      screen.getByText(
        /Force end stream requires a ready live source write connection/
      )
    ).toBeTruthy();
  });

  it("continues unknown totals with wire offset zero, then stops on an exhausted cursor", async () => {
    const user = userEvent.setup();
    const fetch = installFetch(params =>
      json(
        sourcePage(
          "users",
          params,
          [
            {
              id: params.get("cursor") ? 2 : 1,
              name: params.get("cursor") ? "Second user" : "First user",
              suspended: null,
            },
          ],
          {
            total: null,
            nextCursor: params.get("cursor") ? null : "opaque-signed-cursor",
          }
        )
      )
    );
    render(view("users"));
    await screen.findByText("First user");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Next source page",
      }).disabled
    ).toBe(false);
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Next source page",
      })
    );
    await screen.findByText("Second user");
    expect(calls(fetch).at(-1)?.get("cursor")).toBe("opaque-signed-cursor");
    expect(calls(fetch).at(-1)?.get("offset")).toBe("0");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Next source page",
      }).disabled
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Previous source page",
      }).disabled
    ).toBe(false);
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Previous source page",
      })
    );
    await screen.findByText("First user");
    expect(calls(fetch).at(-1)?.has("cursor")).toBe(false);
    expect(calls(fetch).at(-1)?.get("offset")).toBe("0");
  });

  it("keeps offset-only continuation and clears its cursor/position when filters change", async () => {
    const user = userEvent.setup();
    const fetch = installFetch(params =>
      json(
        sourcePage(
          "users",
          params,
          [
            {
              id: 1,
              name: `User offset ${params.get("offset")}`,
              suspended: null,
            },
          ],
          { total: 26 }
        )
      )
    );
    render(view("users"));
    await screen.findByText("User offset 0");
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Next source page",
      })
    );
    await screen.findByText("User offset 25");
    expect(calls(fetch).at(-1)?.get("offset")).toBe("25");
    expect(calls(fetch).at(-1)?.has("cursor")).toBe(false);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search users" }), {
      target: { value: "new filter" },
    });
    await waitFor(() =>
      expect(calls(fetch).at(-1)?.get("q")).toBe("new filter")
    );
    await screen.findByText("User offset 0");
    expect(calls(fetch).at(-1)?.get("offset")).toBe("0");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Previous source page",
      }).disabled
    ).toBe(true);
  });

  it("treats navigation scope as a hint, drops account scope and discards delayed old-account rows", async () => {
    window.history.replaceState({}, "", "/reports?scope=12");
    let resolve!: (response: Response) => void;
    const fetch = installFetch(
      () =>
        new Promise<Response>(done => {
          resolve = done;
        })
    );
    const data = snapshot();
    const rendered = render(view("moderationCases", data));
    const user = userEvent.setup();
    expect(
      screen
        .getByRole("textbox", { name: /Circle ID \(exact required/ })
        .getAttribute("value")
    ).toBe("12");
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Load reports" })
          .disabled
      ).toBe(false)
    );
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", { name: "Load reports" })
    );
    await waitFor(() => expect(calls(fetch)).toHaveLength(1));
    rendered.rerender(
      view("moderationCases", {
        ...data,
        actor: {
          ...data.actor,
          operatorId: "different-operator",
          role: "analyst",
        },
      })
    );
    await act(async () => {
      resolve(
        json({
          table: "moderationCases",
          fields: ["id", "circleId", "status"],
          rows: [{ id: 99, circleId: 12, status: "open" }],
          total: 1,
          offset: 0,
          limit: 25,
          scope: "12",
          notice: "Old synthetic response",
        })
      );
    });
    expect(screen.queryByText("case 99")).toBeNull();
    expect(
      (
        screen.getByRole("textbox", {
          name: /Circle ID \(exact required/,
        }) as HTMLInputElement
      ).value
    ).toBe("");
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Load reports" })
        .disabled
    ).toBe(true);
  });

  it.each(["Missing target", "Foreign target", "Permission denied"])(
    "uses equivalent scoped failure copy for %s without revealing existence",
    async error => {
      window.history.replaceState({}, "", "/reports?scope=12");
      installFetch(() => json({ error }, 403));
      const user = userEvent.setup();
      render(view("moderationCases"));
      await waitFor(() =>
        expect(
          screen.getByRole<HTMLButtonElement>("button", {
            name: "Load reports",
          }).disabled
        ).toBe(false)
      );
      await user.click(
        screen.getByRole<HTMLButtonElement>("button", { name: "Load reports" })
      );
      await screen.findByText("Scoped records unavailable");
      expect(screen.queryByText(error)).toBeNull();
      expect(
        screen.getByText(
          /Missing, foreign, and inaccessible targets disclose no record context. Verify/
        )
      ).toBeTruthy();
    }
  );
});

describe("scope and exhausted-page navigation", () => {
  it("clears the continuation and display position after exact scope or page-size changes", async () => {
    window.history.replaceState({}, "", "/content?scope=12");
    const user = userEvent.setup();
    const fetch = installFetch(params =>
      json(
        sourcePage(
          "posts",
          params,
          [
            {
              id: 30,
              circleId: Number(params.get("scope")),
              text: `Post in circle ${params.get("scope")}`,
              takenDown: null,
            },
          ],
          { total: null, nextCursor: "source-cursor" }
        )
      )
    );
    render(view("posts"));
    await screen.findByText("Post in circle 12");
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Next source page",
      })
    );
    await waitFor(() =>
      expect(calls(fetch).at(-1)?.get("cursor")).toBe("source-cursor")
    );
    await screen.findByText("Post in circle 12");
    fireEvent.change(screen.getByLabelText(/Circle ID \(exact optional/), {
      target: { value: "13" },
    });
    await screen.findByText("Post in circle 13");
    expect(calls(fetch).at(-1)?.has("cursor")).toBe(false);
    expect(calls(fetch).at(-1)?.get("offset")).toBe("0");
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Previous source page",
      }).disabled
    ).toBe(true);
    fireEvent.change(screen.getByRole("spinbutton", { name: "Rows" }), {
      target: { value: "10" },
    });
    await waitFor(() => expect(calls(fetch).at(-1)?.get("limit")).toBe("10"));
    expect(calls(fetch).at(-1)?.has("cursor")).toBe(false);
    expect(calls(fetch).at(-1)?.get("offset")).toBe("0");
  });

  it("allows a return from an empty offset page when an unknown total is exhausted", async () => {
    const user = userEvent.setup();
    installFetch(params =>
      json(
        sourcePage(
          "users",
          params,
          params.get("offset") === "0"
            ? [{ id: 1, name: "Synthetic last user", suspended: null }]
            : [],
          { total: null }
        )
      )
    );
    render(view("users"));
    await screen.findByText("Synthetic last user");
    fireEvent.change(screen.getByRole("spinbutton", { name: "Rows" }), {
      target: { value: "1" },
    });
    await screen.findByText("Synthetic last user");
    await user.click(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Next source page",
      })
    );
    await screen.findByText("No users in these results");
    await user.click(
      screen.getByRole("button", { name: "Previous source page" })
    );
    await screen.findByText("Synthetic last user");
  });

  it("does not render foreign scoped rows from a malformed controlled response", async () => {
    window.history.replaceState({}, "", "/content?scope=12");
    installFetch(params =>
      json(
        sourcePage("posts", params, [
          { id: 30, circleId: 13, text: "Foreign text must stay absent" },
        ])
      )
    );
    render(view("posts"));
    await screen.findByText("Scoped records unavailable");
    expect(screen.queryByText("Foreign text must stay absent")).toBeNull();
    expect(screen.queryByRole("button", { name: "View post" })).toBeNull();
  });
});
