import { describe, expect, it } from "vitest";
import {
  SAVED_VIEW_OPERATOR_SETTING,
  createSavedView,
  deleteSavedView,
  parseSavedViewInput,
  renameSavedView,
  roleMaySeeSharedViews,
  viewsVisibleTo,
  type SavedViewRow,
} from "./saved-views";
import { AdminServiceError } from "./service";
import type { AdminIdentity, AdminTransactionalPool } from "./types";

const owner: AdminIdentity = {
  id: "1",
  operatorId: "11111111-1111-4111-8111-111111111111",
  name: "Owner",
  email: "owner@example.test",
  role: "owner",
  openId: "owner-open",
  isPlatformAdmin: true,
  sessionFingerprint: "a".repeat(64),
  expiresAt: new Date(Date.now() + 60_000),
};

function clientStub(
  handler: (sql: string, values?: readonly unknown[]) => unknown
) {
  const calls: { sql: string; values?: readonly unknown[] }[] = [];
  const client = {
    calls,
    query: async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      return (await handler(sql, values)) ?? { rows: [], rowCount: 0 };
    },
    release: () => undefined,
  };
  const pool = {
    connect: async () => client,
    query: client.query,
  } as unknown as AdminTransactionalPool;
  return { pool, client };
}

describe("shared saved views", () => {
  it("binds the operator for RLS inside the transaction", async () => {
    const { pool, client } = clientStub(sql =>
      sql.includes("FROM circles_admin.saved_views")
        ? { rows: [], rowCount: 0 }
        : undefined
    );
    await (await import("./saved-views")).listSavedViews(pool, owner);
    const setting = client.calls.find(call => call.sql.includes("set_config"));
    expect(setting?.values).toEqual([
      SAVED_VIEW_OPERATOR_SETTING,
      owner.operatorId,
    ]);
    // It must be transaction-local (true), not session-wide.
    expect(setting?.sql).toContain("set_config($1, $2, true)");
    expect(client.calls[0]?.sql).toBe("BEGIN");
  });

  it("refuses a payload that carries anything outside the saved-view shape", () => {
    expect(() =>
      parseSavedViewInput({
        name: "Mine",
        table: "circles",
        q: "",
        scope: "",
        limit: 25,
        shared: true,
        ownerOperatorId: "someone-else",
      })
    ).toThrow(AdminServiceError);
  });

  it("requires an explicit shared flag rather than assuming one", () => {
    expect(() =>
      parseSavedViewInput({
        name: "Mine",
        table: "circles",
        q: "",
        scope: "",
        limit: 25,
      })
    ).toThrow(/shared/);
  });

  it("maps a duplicate name to a 409, not a 500", async () => {
    const { pool } = clientStub(sql => {
      if (sql.includes("INSERT INTO circles_admin.saved_views"))
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      return undefined;
    });
    await expect(
      createSavedView(pool, owner, {
        name: "Dup",
        table: "circles",
        q: "",
        scope: "",
        limit: 25,
        shared: false,
      })
    ).rejects.toMatchObject({ status: 409 });
  });

  it("will not delete a view it does not own", async () => {
    const { pool, client } = clientStub(sql =>
      sql.includes("DELETE FROM circles_admin.saved_views")
        ? { rows: [], rowCount: 0 }
        : undefined
    );
    await expect(
      deleteSavedView(pool, owner, "cccccccc-cccc-4ccc-8ccc-cccccccccccc")
    ).rejects.toMatchObject({
      status: 404,
    });
    const del = client.calls.find(call => call.sql.includes("DELETE FROM"));
    // Ownership is part of the DELETE itself, not only of the RLS policy.
    expect(del?.sql).toContain("owner_operator_id = $2::uuid");

    await expect(deleteSavedView(pool, owner, "abc123")).rejects.toMatchObject({
      status: 400,
    });
  });

  it("renames only the owner name field and refuses foreign ids", async () => {
    const { pool, client } = clientStub(sql => {
      if (sql.includes("UPDATE circles_admin.saved_views"))
        return {
          rows: [
            {
              id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
              name: "Circle triage",
              table_name: "circles",
              query: "",
              scope: "",
              page_limit: 25,
              shared: true,
              owner_operator_id: owner.operatorId,
              updated_at: new Date("2026-12-08T12:00:00.000Z"),
            },
          ],
          rowCount: 1,
        };
      if (sql.includes("FROM circles_admin.operators"))
        return { rows: [{ owner_name: "Owner" }], rowCount: 1 };
      return undefined;
    });
    const renamed = await renameSavedView(pool, owner, {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      name: "Circle triage",
    });
    expect(renamed.name).toBe("Circle triage");
    const update = client.calls.find(call =>
      call.sql.includes("UPDATE circles_admin.saved_views")
    );
    expect(update?.sql).toContain("owner_operator_id = $2::uuid");
    expect(update?.values?.[2]).toBe("Circle triage");

    const missing = clientStub(sql =>
      sql.includes("UPDATE circles_admin.saved_views")
        ? { rows: [], rowCount: 0 }
        : undefined
    );
    await expect(
      renameSavedView(missing.pool, owner, {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        name: "Other",
      })
    ).rejects.toMatchObject({ status: 404 });
  });

  it("refuses rename payloads that carry extra fields", async () => {
    const { pool } = clientStub(() => undefined);
    await expect(
      renameSavedView(pool, owner, {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        name: "Circle triage",
        shared: false,
      })
    ).rejects.toBeInstanceOf(AdminServiceError);
  });

  it("keeps shared views away from analysts", () => {
    const row = (over: Partial<SavedViewRow>): SavedViewRow => ({
      id: "1",
      name: "v",
      table: "circles",
      q: "",
      scope: "",
      limit: 25,
      shared: true,
      ownerOperatorId: owner.operatorId,
      ownerName: "Owner",
      updatedAt: new Date().toISOString(),
      ...over,
    });
    const views = [
      row({}),
      row({ id: "2", shared: false, ownerOperatorId: "other" }),
    ];
    expect(roleMaySeeSharedViews("analyst")).toBe(false);
    const analyst = { ...owner, role: "analyst" as const };
    expect(viewsVisibleTo(views, analyst)).toHaveLength(1);
    expect(viewsVisibleTo(views, owner)).toHaveLength(2);
  });
});
