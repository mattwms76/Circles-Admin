import { describe, expect, it } from "vitest";
import {
  CONFLICT_RETRY_MESSAGE,
  errorMessage,
  errorStatus,
  isAbortError,
  requestErrorMessage,
} from "../../client/src/admin/request-errors";

class StatusError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
  }
}

describe("client request errors", () => {
  it("recognizes only browser abort errors", () => {
    expect(isAbortError(new DOMException("Cancelled", "AbortError"))).toBe(
      true
    );
    expect(isAbortError(new DOMException("Failure", "NetworkError"))).toBe(
      false
    );
    expect(isAbortError(new Error("Cancelled"))).toBe(false);
  });

  it("keeps Error messages and uses the caller fallback for unknown values", () => {
    expect(errorMessage(new Error("Exact failure"), "Fallback")).toBe(
      "Exact failure"
    );
    expect(errorMessage("failure", "Fallback")).toBe("Fallback");
  });

  it("exposes an attached HTTP status only for numbers", () => {
    expect(errorStatus(new StatusError("Conflict", 409))).toBe(409);
    expect(errorStatus(new Error("No status"))).toBeUndefined();
    expect(errorStatus("failure")).toBeUndefined();
  });

  it("maps conflict responses to the review-and-retry message", () => {
    expect(
      requestErrorMessage(
        new StatusError("Action conflicts with current source state", 409),
        "Fallback"
      )
    ).toBe(CONFLICT_RETRY_MESSAGE);
  });

  it("keeps non-conflict messages and falls back for unknown values", () => {
    expect(
      requestErrorMessage(new StatusError("Exact failure", 500), "Fallback")
    ).toBe("Exact failure");
    expect(requestErrorMessage(new Error("Exact failure"), "Fallback")).toBe(
      "Exact failure"
    );
    expect(requestErrorMessage("failure", "Fallback")).toBe("Fallback");
  });
});
