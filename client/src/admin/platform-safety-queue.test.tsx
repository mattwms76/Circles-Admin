// Author: Grok
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { api } from "@/admin/useAdmin";
import {
  PlatformSafetyQueue,
  parsePlatformSafetyPage,
} from "./platform-safety-queue";

vi.mock("@/admin/useAdmin", () => ({
  api: vi.fn(),
  AdminApiError: class extends Error {
    status = 0;
  },
}));

const page = {
  items: [
    {
      id: 12,
      targetType: "post",
      targetId: 4,
      subjectUserId: 9,
      subjectName: "Ada",
      reason: "Spam",
      status: "open",
      createdAt: "2026-12-01T00:00:00.000Z",
      reviewedAt: null,
      openRelated: 2,
    },
  ],
  nextCursor: null,
  total: 1,
  status: "open",
  notice: "Platform safety reports.",
};

describe("platform safety queue", () => {
  it("rejects a payload that is not a safety page", () => {
    expect(parsePlatformSafetyPage(null)).toBeNull();
    expect(
      parsePlatformSafetyPage({ ...page, items: [{ id: "12" }] })
    ).toBeNull();
  });

  it("shows loaded source reports and does not treat a failed read as an empty queue", async () => {
    vi.mocked(api).mockResolvedValueOnce(page);
    const view = render(<PlatformSafetyQueue />);
    expect(screen.getByText("Loading platform safety reports.")).not.toBeNull();
    expect(await screen.findByRole("cell", { name: "Ada" })).not.toBeNull();
    expect(screen.getByText(/1 open platform safety report/)).not.toBeNull();

    vi.mocked(api).mockRejectedValueOnce(new Error("Safety queue refused"));
    await userEvent.click(screen.getByRole("button", { name: "Actioned" }));
    await waitFor(() => {
      expect(screen.getByText(/Safety queue refused/)).not.toBeNull();
    });
    expect(screen.getByText(/not an empty queue/)).not.toBeNull();
    expect(view.queryByRole("cell", { name: "Ada" })).toBeNull();
  });

  it("shows how long open reports have waited, scoped to the loaded page", async () => {
    vi.mocked(api).mockResolvedValueOnce({
      ...page,
      items: [
        { ...page.items[0], id: 13, createdAt: "2026-12-06T23:00:00.000Z" },
        { ...page.items[0], id: 12, createdAt: "2026-12-01T00:00:00.000Z" },
      ],
      total: 2,
    });
    render(
      <PlatformSafetyQueue now={Date.parse("2026-12-07T00:00:00.000Z")} />
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(
      /1 report on this page has waited 3 days/
    );
    expect(
      screen.getByText(/Waiting time on this page only/).textContent
    ).toMatch(/Oldest here: 6 days/);
    expect(screen.getByText("Under 1 day: 1")).not.toBeNull();
    expect(screen.getByText("3 to 7 days: 1")).not.toBeNull();
  });

  it("does not show waiting time for settled reports", async () => {
    vi.mocked(api).mockResolvedValueOnce({ ...page, status: "actioned" });
    render(<PlatformSafetyQueue />);
    await screen.findByRole("cell", { name: "Ada" });
    expect(screen.queryByText(/Waiting time on this page/)).toBeNull();
  });
});
