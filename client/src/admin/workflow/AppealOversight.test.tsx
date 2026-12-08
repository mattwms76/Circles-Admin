import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { createDemo } from "@/admin/demo";
import { AppealOversight } from "./AppealOversight";
import { WorkflowProvider } from "./WorkflowProvider";

function renderFor(postId: string) {
  return render(
    <WorkflowProvider data={createDemo()}>
      <AppealOversight postId={postId} />
    </WorkflowProvider>
  );
}

describe("appeal oversight source status", () => {
  it("shows a pending source appeal and no way to decide it", async () => {
    const pending = createDemo().posts.find(post => post.appealPending)!;
    renderFor(pending.id);
    expect(
      await screen.findByText(
        "A source appeal is pending. This review does not decide it."
      )
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: /uphold|overturn|decide/i })
    ).toBeNull();
  });

  it("says when no source appeal is filed", async () => {
    const other = createDemo().posts.find(post => !post.appealPending)!;
    renderFor(other.id);
    expect(
      await screen.findByText(
        "No source appeal is filed for this post. This review stays advisory and does not decide it."
      )
    ).toBeTruthy();
  });
});
