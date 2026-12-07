// Author: Grok
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  formatDate,
  matches,
  PAGE_SIZE,
  pageItems,
  recordParam,
  titleCase,
  useCloseStaleDetail,
  useResetPageOnChange,
} from "./shared";

describe("matches", () => {
  it("matches everything for an empty query", () => {
    expect(matches("", "anything")).toBe(true);
    expect(matches("   ", "anything")).toBe(true);
  });

  it("requires every term to appear somewhere in the record", () => {
    expect(matches("ava active", "Ava Mitchell", "active")).toBe(true);
    expect(matches("ava suspended", "Ava Mitchell", "active")).toBe(false);
  });

  it("is case-insensitive and tolerant of surrounding whitespace", () => {
    expect(matches("  AVA  ", "ava mitchell")).toBe(true);
  });
});

describe("pageItems", () => {
  const items = Array.from({ length: PAGE_SIZE * 2 + 1 }, (_, i) => i);

  it("slices the requested page and reports the page count", () => {
    const first = pageItems(items, 1);
    expect(first.items).toHaveLength(PAGE_SIZE);
    expect(first.currentPage).toBe(1);
    expect(first.totalPages).toBe(3);
    expect(first.items[0]).toBe(0);

    const last = pageItems(items, 3);
    // A partial final page must hold only the remainder.
    expect(last.items).toHaveLength(1);
  });

  it("clamps an out-of-range page instead of returning nothing", () => {
    expect(pageItems(items, 99).currentPage).toBe(3);
    expect(pageItems(items, 0).currentPage).toBe(1);
  });

  it("reports one page for an empty list", () => {
    const empty = pageItems([], 1);
    expect(empty.totalPages).toBe(1);
    expect(empty.items).toHaveLength(0);
  });
});

describe("formatDate", () => {
  it("formats a valid timestamp", () => {
    expect(formatDate("2026-03-04T10:30:00.000Z")).toMatch(/Mar/);
  });

  it("passes an unparseable value through rather than printing Invalid Date", () => {
    expect(formatDate("not-a-date")).toBe("not-a-date");
  });
});

describe("titleCase", () => {
  it("capitalises each word", () => {
    expect(titleCase("active")).toBe("Active");
    expect(titleCase("user review")).toBe("User Review");
  });
});

describe("recordParam", () => {
  beforeEach(() => window.history.replaceState({}, "", "/"));

  it("returns null when the deep link carries no record", () => {
    expect(recordParam()).toBeNull();
  });

  it("returns the record id from the query string", () => {
    window.history.replaceState({}, "", "/?record=user-42");
    expect(recordParam()).toBe("user-42");
  });
});

describe("useResetPageOnChange", () => {
  it("returns to the first page when a filter changes", () => {
    const setPage = vi.fn();
    const { rerender } = renderHook(
      ({ term }) => useResetPageOnChange(setPage, [term]),
      { initialProps: { term: "a" } }
    );

    // The effect also runs once on mount, which is a no-op because the page
    // already starts at 1.
    expect(setPage).toHaveBeenCalledTimes(1);
    expect(setPage).toHaveBeenCalledWith(1);

    rerender({ term: "ab" });
    // The page must reset or a filter change could land the operator on an
    // empty trailing page.
    expect(setPage).toHaveBeenCalledTimes(2);
    expect(setPage).toHaveBeenLastCalledWith(1);
  });

  it("does not reset when nothing it watches changes", () => {
    const setPage = vi.fn();
    const { rerender } = renderHook(
      ({ term }) => useResetPageOnChange(setPage, [term]),
      { initialProps: { term: "a" } }
    );
    rerender({ term: "a" });
    expect(setPage).toHaveBeenCalledTimes(1);
  });
});

describe("useCloseStaleDetail", () => {
  it("clears a detail id whose record is gone from the snapshot", () => {
    const setDetailId = vi.fn();
    renderHook(() => useCloseStaleDetail("user-1", null, setDetailId));
    expect(setDetailId).toHaveBeenCalledWith(null);
  });

  it("keeps a detail id whose record is still present", () => {
    const setDetailId = vi.fn();
    renderHook(() =>
      useCloseStaleDetail("user-1", { id: "user-1" }, setDetailId)
    );
    expect(setDetailId).not.toHaveBeenCalled();
  });

  it("does nothing when no detail is open", () => {
    const setDetailId = vi.fn();
    renderHook(() => useCloseStaleDetail(null, null, setDetailId));
    expect(setDetailId).not.toHaveBeenCalled();
  });
});
