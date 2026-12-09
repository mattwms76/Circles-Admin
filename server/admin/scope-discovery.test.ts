import { describe, expect, it, vi } from "vitest";

const authority = vi.hoisted(() => ({ allow: false, status: 403 }));

vi.mock("./scoped-read-authority", () => ({
  withScopedReadAuthority: vi.fn(async () => {
    if (!authority.allow) {
      const { AdminServiceError: Denied } = await import("./service");
      throw new Denied(authority.status, "denied");
    }
    return true;
  }),
}));

import { discoverExactScope } from "./scope-discovery";
import { AdminServiceError } from "./service";
import { withScopedReadAuthority } from "./scoped-read-authority";

describe("scope discovery input", () => {
  it("rejects unknown fields and non-positive ids", async () => {
    const pool = { connect: vi.fn() } as never;
    const actor = {
      operatorId: "00000000-0000-0000-0000-000000000001",
      openId: "op",
      sessionFingerprint: "fp",
      role: "admin",
      id: "op",
    } as never;

    await expect(
      discoverExactScope(pool, actor, "app", {
        kind: "circleId",
        id: 1,
        extra: true,
      })
    ).rejects.toBeInstanceOf(AdminServiceError);

    await expect(
      discoverExactScope(pool, actor, "app", { kind: "circleId", id: "abc" })
    ).rejects.toBeInstanceOf(AdminServiceError);

    await expect(
      discoverExactScope(pool, actor, "app", { kind: "userId", id: 1 })
    ).rejects.toBeInstanceOf(AdminServiceError);
  });
});

describe("exact scope discovery does not leak private rows", () => {
  const actor = {
    operatorId: "00000000-0000-0000-0000-000000000001",
    openId: "op",
    sessionFingerprint: "fp",
    role: "admin",
    id: "op",
  } as never;

  function poolFor(rows: { privacy?: string | null }[]) {
    const query = vi.fn(async (sql: string) => {
      expect(sql).not.toMatch(/\b(name|title|description|member)\b/i);
      return { rows, rowCount: rows.length };
    });
    const release = vi.fn();
    const pool = {
      connect: vi.fn(async () => ({ query, release })),
    } as never;
    return { pool, query, release };
  }

  it("treats an unauthorized private circle the same as a missing id", async () => {
    authority.allow = false;
    const missing = poolFor([]);
    const hidden = poolFor([{ privacy: "private" }]);
    const absent = await discoverExactScope(missing.pool, actor, "app", {
      kind: "circleId",
      id: 44,
    });
    const denied = await discoverExactScope(hidden.pool, actor, "app", {
      kind: "circleId",
      id: 44,
    });
    expect(denied).toEqual(absent);
    expect(denied).toEqual({
      kind: "circleId",
      id: 44,
      exists: false,
      accessible: false,
    });
    expect(hidden.release).toHaveBeenCalled();
  });

  it("confirms a public circle without any private fields", async () => {
    const { pool } = poolFor([{ privacy: "public" }]);
    await expect(
      discoverExactScope(pool, actor, "app", { kind: "circleId", id: 7 })
    ).resolves.toEqual({
      kind: "circleId",
      id: 7,
      exists: true,
      accessible: true,
      privacy: "public",
    });
  });

  it("confirms a private circle only after scoped authority", async () => {
    authority.allow = true;
    const { pool } = poolFor([{ privacy: "private" }]);
    await expect(
      discoverExactScope(pool, actor, "app", { kind: "postId", id: 8 })
    ).resolves.toEqual({
      kind: "postId",
      id: 8,
      exists: true,
      accessible: true,
      privacy: "private",
    });
    expect(withScopedReadAuthority).toHaveBeenCalled();
    authority.allow = false;
  });

  it("hides a post whose circle is missing unless scoped authority passes", async () => {
    authority.allow = false;
    vi.mocked(withScopedReadAuthority).mockClear();
    const missing = poolFor([]);
    const orphan = poolFor([{ privacy: null }]);
    const absent = await discoverExactScope(missing.pool, actor, "app", {
      kind: "postId",
      id: 9,
    });
    const hidden = await discoverExactScope(orphan.pool, actor, "app", {
      kind: "postId",
      id: 9,
    });
    expect(hidden).toEqual(absent);
    expect(withScopedReadAuthority).toHaveBeenCalled();

    authority.allow = true;
    vi.mocked(withScopedReadAuthority).mockClear();
    const allowed = poolFor([{ privacy: null }]);
    await expect(
      discoverExactScope(allowed.pool, actor, "app", {
        kind: "streamId",
        id: 11,
      })
    ).resolves.toEqual({
      kind: "streamId",
      id: 11,
      exists: true,
      accessible: true,
      privacy: "unknown",
    });
    authority.allow = false;
  });

  it("reports a source outage instead of calling the id missing", async () => {
    authority.allow = false;
    authority.status = 503;
    const hidden = poolFor([{ privacy: "private" }]);
    await expect(
      discoverExactScope(hidden.pool, actor, "app", {
        kind: "circleId",
        id: 44,
      })
    ).rejects.toMatchObject({ status: 503 });
    authority.status = 403;
  });
});
