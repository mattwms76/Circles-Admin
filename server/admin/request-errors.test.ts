// Author: Grok
import { describe, expect, it } from "vitest";
import {
  errorMessage,
  isAbortError,
} from "../../client/src/admin/request-errors";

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
});
