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
});
