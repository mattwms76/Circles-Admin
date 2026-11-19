import { describe, expect, it } from "vitest";
import {
  SAVED_VIEW_LIMITS,
  canLoadSavedView,
  validateSavedView,
  type SavedView,
  type SavedViewIdentity,
} from "../../shared/enhancements/saved-views";
import {
  clearAllSavedViews,
  readSavedViews,
  savedViewsStorageKey,
  writeSavedViews,
} from "../../client/src/admin/saved-views";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: key => values.get(key) ?? null,
    key: index => [...values.keys()][index] ?? null,
    removeItem: key => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  } as Storage;
}

const owner: SavedViewIdentity = {
  mode: "live",
  operatorId: "operator-one",
  role: "owner",
};

function view(id: string, overrides: Partial<SavedView> = {}): SavedView {
  return {
    id,
    name: "Open circles",
    table: "circles",
    q: "open",
    scope: "42",
    limit: 25,
    ...overrides,
  };
}

describe("saved-view browser-local contract", () => {
  it("saves, loads, renames, and deletes only the permitted preference fields", () => {
    const storage = memoryStorage();
    const first = view("view-one");

    expect(writeSavedViews(owner, [first], storage)).toMatchObject({
      ok: true,
    });
    expect(readSavedViews(owner, storage)).toEqual({
      views: [first],
      error: null,
    });

    const renamed = { ...first, name: "Circle triage" };
    expect(writeSavedViews(owner, [renamed], storage)).toMatchObject({
      ok: true,
      views: [renamed],
    });
    expect(readSavedViews(owner, storage).views[0]).toEqual(renamed);

    expect(writeSavedViews(owner, [], storage)).toMatchObject({ ok: true });
    expect(storage.getItem(savedViewsStorageKey(owner))).toBeNull();
    expect(readSavedViews(owner, storage)).toEqual({ views: [], error: null });
  });

  it("enforces code-point, schema-table, numeric-scope, and row-limit bounds", () => {
    const valid = validateSavedView(view("valid-view"));
    expect(valid).toMatchObject({ ok: true });

    expect(
      validateSavedView({
        ...view("long-name"),
        name: "🙂".repeat(SAVED_VIEW_LIMITS.maxNameCodePoints + 1),
      })
    ).toMatchObject({ ok: false });
    expect(
      validateSavedView({
        ...view("long-query"),
        q: "q".repeat(SAVED_VIEW_LIMITS.maxQueryCodePoints + 1),
      })
    ).toMatchObject({ ok: false });
    expect(
      validateSavedView({ ...view("unknown"), table: "not_a_table" })
    ).toMatchObject({
      ok: false,
    });
    expect(
      validateSavedView({ ...view("scope-alpha"), scope: "42x" })
    ).toMatchObject({
      ok: false,
    });
    expect(
      validateSavedView({
        ...view("scope-long"),
        scope: "1".repeat(SAVED_VIEW_LIMITS.maxScopeDigits + 1),
      })
    ).toMatchObject({ ok: false });
    expect(
      validateSavedView({ ...view("zero-limit"), limit: 0 })
    ).toMatchObject({
      ok: false,
    });
    expect(
      validateSavedView({ ...view("large-limit"), limit: 51 })
    ).toMatchObject({
      ok: false,
    });
  });

  it("caps storage at ten views and never persists rows or other unknown data", () => {
    const storage = memoryStorage();
    const ten = Array.from({ length: SAVED_VIEW_LIMITS.maxViews }, (_, index) =>
      view(`view-${index}`)
    );
    expect(writeSavedViews(owner, ten, storage)).toMatchObject({ ok: true });
    expect(
      writeSavedViews(owner, [...ten, view("over-quota")], storage)
    ).toMatchObject({ ok: false });

    const withRows = {
      ...view("without-rows"),
      rows: [{ id: 1, private: "must not persist" }],
      note: "must not persist",
      token: "must not persist",
      operatorId: "must not persist",
    };
    expect(writeSavedViews(owner, [withRows], storage)).toMatchObject({
      ok: true,
    });
    const storedJson = storage.getItem(savedViewsStorageKey(owner)) ?? "";
    expect(Object.keys(JSON.parse(storedJson)[0]).sort()).toEqual([
      "id",
      "limit",
      "name",
      "q",
      "scope",
      "table",
    ]);
    expect(readSavedViews(owner, storage).views).toEqual([
      view("without-rows"),
    ]);
  });

  it("isolates local preferences by mode, operator, and role", () => {
    const storage = memoryStorage();
    const otherOperator: SavedViewIdentity = {
      ...owner,
      operatorId: "operator-two",
    };
    const demoOwner: SavedViewIdentity = { ...owner, mode: "demo" };
    const admin: SavedViewIdentity = { ...owner, role: "admin" };

    writeSavedViews(owner, [view("owner-live")], storage);
    expect(readSavedViews(otherOperator, storage).views).toEqual([]);
    expect(readSavedViews(demoOwner, storage).views).toEqual([]);
    expect(readSavedViews(admin, storage).views).toEqual([]);
    expect(
      new Set([
        savedViewsStorageKey(owner),
        savedViewsStorageKey(otherOperator),
      ]).size
    ).toBe(2);
  });

  it("makes saved tables unavailable after a role downgrade or policy narrowing", () => {
    const privateDirectory = view("profiles-view", { table: "profiles" });
    expect(canLoadSavedView(privateDirectory, "owner")).toBe(true);
    expect(canLoadSavedView(privateDirectory, "moderator")).toBe(false);
    expect(canLoadSavedView(privateDirectory, "analyst")).toBe(false);
    expect(
      canLoadSavedView(view("circle-view"), "owner", undefined, ["profiles"])
    ).toBe(false);
  });

  it("reports malformed storage while retaining only valid, sanitized values", () => {
    const storage = memoryStorage();
    storage.setItem(savedViewsStorageKey(owner), "{not json");
    expect(readSavedViews(owner, storage)).toMatchObject({
      views: [],
      error: expect.stringContaining("malformed"),
    });

    storage.setItem(
      savedViewsStorageKey(owner),
      JSON.stringify([
        { ...view("safe-view"), rows: [{ hidden: true }] },
        { id: "bad-id", name: "No table", q: "", scope: "", limit: 20 },
      ])
    );
    const result = readSavedViews(owner, storage);
    expect(result.error).toContain("invalid data");
    expect(result.views).toEqual([view("safe-view")]);
    expect(result.views[0]).not.toHaveProperty("rows");
  });
});

describe("clearing saved views on logout", () => {
  it("removes every operator's saved-views key and leaves unrelated keys alone", () => {
    const storage = memoryStorage();
    const other: SavedViewIdentity = {
      mode: "live",
      operatorId: "operator-two",
      role: "analyst",
    };
    expect(writeSavedViews(owner, [view("a")], storage).ok).toBe(true);
    expect(writeSavedViews(other, [view("b")], storage).ok).toBe(true);
    storage.setItem("unrelated", "keep");
    clearAllSavedViews(storage);
    expect(readSavedViews(owner, storage).views).toEqual([]);
    expect(readSavedViews(other, storage).views).toEqual([]);
    expect(storage.getItem(savedViewsStorageKey(owner))).toBeNull();
    expect(storage.getItem("unrelated")).toBe("keep");
  });

  it("never throws when storage is blocked or failing", () => {
    expect(() => clearAllSavedViews(null)).not.toThrow();
    const broken = {
      get length(): number {
        throw new Error("blocked");
      },
    } as unknown as Storage;
    expect(() => clearAllSavedViews(broken)).not.toThrow();
  });
});
