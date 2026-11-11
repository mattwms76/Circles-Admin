// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReviewHandoffsPanelProps } from "../../client/src/admin/ReviewHandoffsPanel";
import { createDemo } from "../../client/src/admin/demo";
import { MOBILE_SCHEMA } from "../../shared/parity";
import { TABLE_POLICIES } from "../../shared/parity-policy";
import DataWorkspace from "../../client/src/pages/admin/DataWorkspace";
const callbacks = vi.hoisted(() => ({
  list: [] as ReviewHandoffsPanelProps[],
}));
vi.mock("../../client/src/admin/ReviewHandoffsPanel", () => ({
  ReviewHandoffsPanel: (props: ReviewHandoffsPanelProps) => {
    callbacks.list.push(props);
    return null;
  },
}));
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  callbacks.list.length = 0;
  vi.unstubAllGlobals();
});

describe("DataWorkspace independent originating-parent guard", () => {
  it.each(["different-circle", "returned-circle", "unmounted"])(
    "ignores old child callbacks for a %s parent without aborting newer source data",
    async context => {
      let resolve!: (value: Response) => void;
      const page = new Promise<Response>(res => {
        resolve = res;
      });
      let signal: AbortSignal | undefined;
      const fetchMock = vi.fn((path: string, init?: RequestInit) => {
        if (path === "/api/admin/schema")
          return Promise.resolve(
            new Response(
              JSON.stringify({
                schema: "circles_app",
                projectRef: MOBILE_SCHEMA.projectRef,
                source: "live",
                ready: true,
                sourceWritesReady: false,
                checkedAt: null,
                capturedAt: MOBILE_SCHEMA.capturedAt,
                policies: TABLE_POLICIES,
                tableCount: 27,
                diagnostics: { issues: [], truncated: false, guidance: [] },
              })
            )
          );
        signal = init?.signal as AbortSignal;
        return page;
      });
      vi.stubGlobal("fetch", fetchMock);
      const data = createDemo();
      data.actor = {
        ...data.actor,
        operatorId: "synthetic-operator",
        role: "moderator",
      };
      data.connection = {
        mode: "live",
        ready: true,
        writesReady: false,
        message: "Synthetic test",
      };
      const rendered = render(
        createElement(DataWorkspace, {
          data,
          search: "",
          initialTable: "moderationCases",
          title: "Moderation",
        })
      );
      await waitFor(() =>
        expect(screen.getAllByText("Live source").length).toBeGreaterThan(0)
      );
      const scope = screen.getByRole("textbox", { name: "Circle ID required" });
      fireEvent.change(scope, { target: { value: "10" } });
      const oldCallback = callbacks.list.find(
        props => props.circleId === "10"
      )!.onResolved!;
      fireEvent.change(scope, { target: { value: "12" } });
      if (context === "returned-circle")
        fireEvent.change(scope, { target: { value: "10" } });
      const selected = context === "returned-circle" ? "10" : "12";
      fireEvent.click(screen.getByRole("button", { name: "Browse source" }));
      await waitFor(() => expect(signal).toBeDefined());
      if (context === "unmounted") rendered.unmount();
      const abortedBefore = signal!.aborted;
      const callsBefore = fetchMock.mock.calls.length;
      // Deliberately invoke an old child's completion even though the production
      // child now guards it too. This proves the parent guard independently.
      await act(async () => oldCallback());
      expect(signal!.aborted).toBe(abortedBefore);
      expect(fetchMock).toHaveBeenCalledTimes(callsBefore);
      await act(async () =>
        resolve(
          new Response(
            JSON.stringify({
              table: "moderationCases",
              fields: ["id", "circleId", "status"],
              rows: [
                { id: "new-parent-page", circleId: selected, status: "open" },
              ],
              scope: selected,
              offset: 0,
              limit: 25,
              total: 1,
              notice: "Synthetic projection",
            })
          )
        )
      );
      if (context !== "unmounted") await screen.findByText("new-parent-page");
    }
  );
});
