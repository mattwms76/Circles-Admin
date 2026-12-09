import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createDemo } from "@/admin/demo";
import type { AdminAction } from "@shared/admin";
import { LivePage } from "./LivePage";

describe("LivePage co-hosts", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("shows the primary host, active and earlier co-hosts, and who muted a viewer", () => {
    const data = createDemo();
    render(
      <LivePage
        data={data}
        search=""
        can={() => false}
        runAction={vi.fn() as (action: AdminAction) => Promise<void>}
        busy={false}
        error=""
        refresh={vi.fn().mockResolvedValue(undefined)}
      />
    );
    expect(screen.getByText(/Hosted by Noah Carter/)).not.toBeNull();
    expect(screen.getByText(/Co-host: Ada Okonkwo/)).not.toBeNull();
    expect(screen.getAllByText(/invited by Noah Carter/).length).toBe(2);
    expect(screen.getByText(/Earlier co-host: Sam Rivera/)).not.toBeNull();
    expect(
      screen.getByText(/Muted: Guest viewer by Ada Okonkwo/)
    ).not.toBeNull();
    expect(screen.queryByText(/Invite co-host/)).toBeNull();
  });
});
