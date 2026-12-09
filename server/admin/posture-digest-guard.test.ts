import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("posture digest cross-site guard", () => {
  it("rejects a digest POST that lacks the same guard as posture check", () => {
    const source = readFileSync(
      new URL("./routes.ts", import.meta.url),
      "utf8"
    );
    const start = source.indexOf('app.post("/api/admin/posture/digest"');
    const handler = source.slice(
      start,
      source.indexOf("registerWorkflowRoutes", start)
    );
    const guard = handler.indexOf("actionRequestIsSafe");
    const actor = handler.indexOf("actorFor");
    expect(start).toBeGreaterThan(-1);
    expect(guard).toBeGreaterThan(-1);
    expect(actor).toBeGreaterThan(guard);
    expect(handler).toContain("Administrative request was not accepted");
  });
});
