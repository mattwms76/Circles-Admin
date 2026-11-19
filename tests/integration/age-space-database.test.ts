/**
 * Database-backed proof of the Teen/Adult age-space guards.
 *
 * The unit tests in server/admin mock the database, so they can only check that
 * a query LOOKS right. This suite runs the real SQL against a real PostgreSQL 17:
 *   1. the shared SQL pieces (server/admin/age-space-sql.ts) over a truth table;
 *   2. every runtime-callable native_* function called DIRECTLY as the admin
 *      runtime role (skipping the server-side guard) must refuse cross-space,
 *      unknown-space and under-16 subjects, with no source effect and no audit
 *      row, and still work for a same-space target (migration 0011);
 *   3. the user directory's post and circle counts never cross spaces.
 *
 * It needs PostgreSQL 17 server binaries (postgres, initdb, pg_ctl, psql). It
 * builds a throwaway cluster in /tmp with NO TCP listener (scripts/fixture-
 * postgres.sh) and never touches any other database. Set POSTGRES_BIN to the
 * bin directory. Without the binaries the whole suite is SKIPPED with a message.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AGE_SPACES } from "../../shared/age-space";
import {
  knownSpaceSql,
  postSpaceSql,
  sameSpaceSql,
  streamSpaceSql,
} from "../../server/admin/age-space-sql";
import {
  executeNativeAction,
  loadDataPage,
} from "../../server/admin/parity-service";
import { clearSourceReadinessCache } from "../../server/admin/source-readiness";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../../server/admin/store";
import type { AdminIdentity } from "../../server/admin/types";

const root = path.resolve(import.meta.dirname, "../..");
const APP_ID = "circles-admin-rehearsal";
const PORT = 55439;

function findPostgresBin(): string | null {
  const candidates = [
    process.env.POSTGRES_BIN,
    "/home/ubuntu/.cache/circles-pg17/root/usr/lib/postgresql/17/bin",
    "/usr/lib/postgresql/17/bin",
  ];
  for (const dir of candidates) {
    if (!dir) continue;
    const complete = ["postgres", "initdb", "pg_ctl", "psql"].every(program =>
      existsSync(path.join(dir, program))
    );
    if (!complete) continue;
    try {
      const version = execFileSync(path.join(dir, "postgres"), ["--version"], {
        encoding: "utf8",
        timeout: 10_000,
      });
      if (/PostgreSQL\) 17\./.test(version)) return dir;
    } catch {
      // Not runnable here; try the next candidate.
    }
  }
  return null;
}

const postgresBin = findPostgresBin();
if (!postgresBin) {
  console.warn(
    "[age-space-database] SKIPPED: no PostgreSQL 17 server binaries (postgres, initdb, pg_ctl, psql) " +
      "were found. Set POSTGRES_BIN to a PostgreSQL 17 bin directory to run the database-backed " +
      "age-space suite. Nothing is run against any other database."
  );
}

// Fixture identities (disposable database only).
const OP_USER = 1;
const TEEN = 11,
  ADULT = 12,
  UNKNOWN = 13,
  UNDER16 = 14,
  NO_PROFILE = 15;
const TEEN_CIRCLE = 101,
  ADULT_CIRCLE = 102,
  UNKNOWN_CIRCLE = 103;
const POST_TEEN_IN_TEEN = 201,
  POST_ADULT_IN_TEEN = 202,
  POST_ADULT_IN_ADULT = 203,
  POST_TEEN_IN_ADULT = 204;
const CASE_CLEAN = 301,
  CASE_ADULT_POST_IN_TEEN = 302,
  CASE_TEEN_SUBJECT_IN_ADULT = 303,
  CASE_UNKNOWN_SUBJECT = 304;
const STREAM_TEEN = 401,
  STREAM_ADULT_HOST_IN_TEEN = 402,
  STREAM_UNKNOWN_HOST = 403;

describe.skipIf(!postgresBin)(
  postgresBin
    ? "age-space guards against a real PostgreSQL"
    : "age-space guards against a real PostgreSQL (SKIPPED: PostgreSQL 17 server binaries not found; set POSTGRES_BIN)",
  () => {
    let cluster = "";
    let owner: Pool;
    let runtime: Pool;
    let actor: AdminIdentity;
    const previousAppId = process.env.MANUS_PROJECT_ID;

    const q = (sql: string, values: unknown[] = []) => owner.query(sql, values);
    const scalar = async (sql: string, values: unknown[] = []) =>
      (await q(sql, values)).rows[0]?.v;

    /** Calls a native function straight on the database as the runtime role. */
    async function direct(fn: string, args: unknown[], types: string[]) {
      const placeholders = [
        "$1::uuid",
        "$2::text",
        "$3::text",
        "$4::text",
        "$5::uuid",
        "$6::text",
        "$7::text",
        ...types.map((type, i) => `$${i + 8}::${type}`),
      ].join(", ");
      return runtime.query(`SELECT circles_admin.${fn}(${placeholders})`, [
        actor.operatorId,
        actor.openId,
        actor.sessionFingerprint,
        APP_ID,
        randomUUID(),
        "a".repeat(64),
        "Direct database guard test",
        ...args,
      ]);
    }
    const auditCount = async () =>
      Number(
        await scalar(`SELECT count(*)::int AS v FROM circles_admin.audit`)
      );
    const roleOf = async (circle: number, user: number) =>
      (await scalar(
        `SELECT role::text AS v FROM circles_app.memberships WHERE "circleId"=$1 AND "userId"=$2`,
        [circle, user]
      )) as string | undefined;

    async function expectRefused(promise: Promise<unknown>) {
      await expect(promise).rejects.toThrow(/NATIVE_FORBIDDEN/);
    }

    beforeAll(async () => {
      process.env.MANUS_PROJECT_ID = APP_ID;
      const output = execFileSync(
        "bash",
        [path.join(root, "scripts/fixture-postgres.sh"), "up"],
        {
          encoding: "utf8",
          env: { ...process.env, POSTGRES_BIN: postgresBin! },
          timeout: 240_000,
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
      cluster = output.trim().split("\n").pop()!;
      if (!cluster.startsWith("/tmp/circles-admin-rehearsal."))
        throw new Error("Fixture did not report a disposable cluster");
      const options = {
        host: cluster,
        port: PORT,
        database: "postgres",
        max: 2,
      };
      owner = new Pool({ ...options, user: "postgres" });
      runtime = new Pool({ ...options, user: "circles_admin_runtime" });

      await q(`
      INSERT INTO circles_app.users(id,"openId",name,role) VALUES
        (${OP_USER},'guard-operator','Guard Operator','admin'),
        (${TEEN},'guard-teen','Guard Teen','user'),(${ADULT},'guard-adult','Guard Adult','user'),
        (${UNKNOWN},'guard-unknown','Guard Unknown','user'),(${UNDER16},'guard-under16','Guard Under16','user'),
        (${NO_PROFILE},'guard-noprofile','Guard NoProfile','user');
      -- 'under16' is not a label the proposed CHECK allows; the guards must not
      -- depend on that CHECK, so drop it in this disposable database only.
      ALTER TABLE circles_app.profiles DROP CONSTRAINT IF EXISTS profiles_age_space_check;
      INSERT INTO circles_app.profiles(id,"userId",name,handle,bio,avatar,"ageSpace") VALUES
        (${OP_USER},${OP_USER},'Guard Operator','guard_op','','','adult'),
        (${TEEN},${TEEN},'Guard Teen','guard_teen','','','teen'),
        (${ADULT},${ADULT},'Guard Adult','guard_adult','','','adult'),
        (${UNKNOWN},${UNKNOWN},'Guard Unknown','guard_unknown','','',NULL),
        (${UNDER16},${UNDER16},'Guard Under16','guard_under16','','','under16');
      INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy,"ageSpace") VALUES
        (${TEEN_CIRCLE},${OP_USER},'Guard Teen Circle','Synthetic','Books','public','teen'),
        (${ADULT_CIRCLE},${OP_USER},'Guard Adult Circle','Synthetic','Books','public','adult'),
        (${UNKNOWN_CIRCLE},${OP_USER},'Guard Unknown Circle','Synthetic','Books','public',NULL);
      INSERT INTO circles_app.memberships("circleId","userId",role) VALUES
        (${TEEN_CIRCLE},${OP_USER},'owner'),(${ADULT_CIRCLE},${OP_USER},'owner'),(${UNKNOWN_CIRCLE},${OP_USER},'owner'),
        (${TEEN_CIRCLE},${TEEN},'member'),(${TEEN_CIRCLE},${ADULT},'member'),
        (${TEEN_CIRCLE},${UNKNOWN},'member'),(${TEEN_CIRCLE},${UNDER16},'member'),
        (${ADULT_CIRCLE},${TEEN},'pending'),(${ADULT_CIRCLE},${ADULT},'pending'),
        (${ADULT_CIRCLE},${UNKNOWN},'pending'),(${ADULT_CIRCLE},${NO_PROFILE},'pending'),
        (${UNKNOWN_CIRCLE},${ADULT},'pending');
      INSERT INTO circles_app.posts(id,"authorId","circleId",text,"mediaType") VALUES
        (${POST_TEEN_IN_TEEN},${TEEN},${TEEN_CIRCLE},'GUARD teen post in teen circle','text'),
        (${POST_ADULT_IN_TEEN},${ADULT},${TEEN_CIRCLE},'GUARD adult post in teen circle','text'),
        (${POST_ADULT_IN_ADULT},${ADULT},${ADULT_CIRCLE},'GUARD adult post in adult circle','text'),
        (${POST_TEEN_IN_ADULT},${TEEN},${ADULT_CIRCLE},'GUARD teen post in adult circle','text');
      INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId","reportCount") VALUES
        (${CASE_CLEAN},${TEEN_CIRCLE},${POST_TEEN_IN_TEEN},${POST_TEEN_IN_TEEN},${TEEN},1),
        (${CASE_ADULT_POST_IN_TEEN},${TEEN_CIRCLE},${POST_ADULT_IN_TEEN},${POST_ADULT_IN_TEEN},${ADULT},1),
        (${CASE_TEEN_SUBJECT_IN_ADULT},${ADULT_CIRCLE},${POST_ADULT_IN_ADULT},${POST_ADULT_IN_ADULT},${TEEN},1),
        (${CASE_UNKNOWN_SUBJECT},${ADULT_CIRCLE},NULL,${POST_TEEN_IN_ADULT},${UNKNOWN},1);
      INSERT INTO circles_app.streams(id,"hostId",title,"circleId",status,"readyAt") VALUES
        (${STREAM_TEEN},${TEEN},'Guard teen stream',NULL,'live',now()),
        (${STREAM_ADULT_HOST_IN_TEEN},${ADULT},'Guard cross-space stream',${TEEN_CIRCLE},'live',now()),
        (${STREAM_UNKNOWN_HOST},${UNKNOWN},'Guard unknown host stream',NULL,'live',now());
    `);
      const operatorId = randomUUID();
      await q(
        `INSERT INTO circles_admin.operators (id,name,email,open_id,role) VALUES ($1,'Guard Operator','guard@example.com','guard-operator','owner')`,
        [operatorId]
      );
      const fingerprint = fingerprintSessionId(randomUUID());
      const expiresAt = new Date(Date.now() + 3_600_000);
      await createDurableAdminSession(runtime, {
        fingerprint,
        operatorId,
        appId: APP_ID,
        expiresAt,
      });
      actor = {
        id: String(OP_USER),
        operatorId,
        name: "Guard Operator",
        email: "guard@example.com",
        role: "owner",
        openId: "guard-operator",
        isPlatformAdmin: true,
        sessionFingerprint: fingerprint,
        expiresAt,
      };
    }, 300_000);

    afterAll(async () => {
      if (previousAppId === undefined) delete process.env.MANUS_PROJECT_ID;
      else process.env.MANUS_PROJECT_ID = previousAppId;
      await runtime?.end();
      await owner?.end();
      if (cluster)
        execFileSync(
          "bash",
          [path.join(root, "scripts/fixture-postgres.sh"), "down", cluster],
          { timeout: 60_000, stdio: "ignore" }
        );
    }, 120_000);

    describe("shared SQL pieces", () => {
      const labels: Array<string | null> = [
        ...AGE_SPACES,
        null,
        "",
        "under16",
        "TEEN",
        "child",
      ];
      it("knownSpaceSql accepts exactly the established spaces", async () => {
        for (const label of labels) {
          const known = await scalar(
            `SELECT ${knownSpaceSql("v")} AS v FROM (SELECT $1::text AS v) t`,
            [label]
          );
          // SQL NULL (unknown) must be treated as "not known" by callers.
          expect(known === true).toBe(label === "teen" || label === "adult");
        }
      });

      it("sameSpaceSql is true only for two equal established spaces", async () => {
        for (const left of labels)
          for (const right of labels) {
            const same = await scalar(
              `SELECT ${sameSpaceSql("l", "r")} AS v FROM (SELECT $1::text AS l, $2::text AS r) t`,
              [left, right]
            );
            const expected =
              (left === "teen" || left === "adult") && left === right;
            expect(same === true).toBe(expected);
          }
      });

      it("post and stream space close mismatched author/host and circle", async () => {
        const post = async (
          circle: number | null,
          circleSpace: string | null,
          author: string | null
        ) =>
          scalar(
            `SELECT ${postSpaceSql("po", "c", "ap")} AS v
             FROM (SELECT $1::int AS "circleId") po,
                  (SELECT $2::text AS "ageSpace") c,
                  (SELECT $3::text AS "ageSpace") ap`,
            [circle, circleSpace, author]
          );
        expect(await post(null, null, "teen")).toBe("teen");
        expect(await post(null, null, null)).toBeNull();
        expect(await post(null, null, "under16")).toBe("under16"); // filtered by knownSpaceSql
        expect(await post(1, "teen", "teen")).toBe("teen");
        expect(await post(1, "teen", "adult")).toBeNull();
        expect(await post(1, null, null)).toBeNull();
        expect(await post(1, "adult", null)).toBeNull();
        const stream = async (
          circle: number | null,
          circleSpace: string | null,
          host: string | null
        ) =>
          scalar(
            `SELECT ${streamSpaceSql("s", "c", "hp")} AS v
             FROM (SELECT $1::int AS "circleId") s,
                  (SELECT $2::text AS "ageSpace") c,
                  (SELECT $3::text AS "ageSpace") hp`,
            [circle, circleSpace, host]
          );
        expect(await stream(null, null, "adult")).toBe("adult");
        expect(await stream(2, "teen", "adult")).toBeNull();
        expect(await stream(2, "adult", "adult")).toBe("adult");
      });
    });

    describe("native functions refuse by themselves (migration 0011)", () => {
      const snapshot = async () =>
        JSON.stringify([
          (
            await q(
              `SELECT "circleId","userId",role::text FROM circles_app.memberships ORDER BY 1,2`
            )
          ).rows,
          (
            await q(
              `SELECT id,name,handle,bio FROM circles_app.profiles ORDER BY id`
            )
          ).rows,
          (
            await q(
              `SELECT id,"welcomeMessage",rules,"pinnedPostId" FROM circles_app.circles ORDER BY id`
            )
          ).rows,
          (await q(`SELECT id,status FROM circles_app.streams ORDER BY id`))
            .rows,
          (
            await q(
              `SELECT id,status FROM circles_app."moderationCases" ORDER BY id`
            )
          ).rows,
          (await q(`SELECT id FROM circles_app.posts ORDER BY id`)).rows,
          (
            await q(
              `SELECT count(*)::int AS n FROM circles_app."moderationActions"`
            )
          ).rows,
        ]);

      it("membership actions refuse cross-space, unknown, under-16 and profile-less targets", async () => {
        const before = await snapshot();
        const audits = await auditCount();
        const cases: Array<[string, number, number, string[]]> = [
          ["native_membership_approve", ADULT_CIRCLE, TEEN, []],
          ["native_membership_approve", ADULT_CIRCLE, UNKNOWN, []],
          ["native_membership_approve", ADULT_CIRCLE, NO_PROFILE, []],
          ["native_membership_approve", UNKNOWN_CIRCLE, ADULT, []],
          ["native_membership_role", TEEN_CIRCLE, ADULT, ["moderator"]],
          ["native_membership_role", TEEN_CIRCLE, UNDER16, ["moderator"]],
          ["native_membership_remove", TEEN_CIRCLE, UNKNOWN, []],
          ["native_membership_remove", TEEN_CIRCLE, UNDER16, []],
          ["native_membership_remove", TEEN_CIRCLE, ADULT, []],
        ];
        for (const [fn, circle, user, extra] of cases) {
          await expectRefused(
            direct(
              fn,
              [circle, user, ...extra],
              ["int", "int", ...extra.map(() => "text")]
            )
          );
        }
        expect(await snapshot()).toBe(before);
        expect(await auditCount()).toBe(audits);
      });

      it("circle actions refuse an unestablished circle and a cross-space pin", async () => {
        const before = await snapshot();
        await expectRefused(
          direct(
            "native_circle_home",
            [UNKNOWN_CIRCLE, "Hello", JSON.stringify(["Be kind"])],
            ["int", "text", "jsonb"]
          )
        );
        await expectRefused(
          direct("native_circle_pin", [UNKNOWN_CIRCLE, null], ["int", "int"])
        );
        await expectRefused(
          direct(
            "native_circle_pin",
            [TEEN_CIRCLE, POST_ADULT_IN_TEEN],
            ["int", "int"]
          )
        );
        expect(await snapshot()).toBe(before);
      });

      it("circle-home read is closed for an unestablished circle", async () => {
        await expectRefused(
          runtime.query(
            `SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::int)`,
            [
              actor.operatorId,
              actor.openId,
              actor.sessionFingerprint,
              APP_ID,
              UNKNOWN_CIRCLE,
            ]
          )
        );
        const home = await runtime.query(
          `SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::int) AS v`,
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            APP_ID,
            TEEN_CIRCLE,
          ]
        );
        expect(home.rows[0].v).toMatchObject({ rules: [] });
      });

      it("profile correction refuses unknown-space and under-16 people", async () => {
        const before = await snapshot();
        for (const user of [UNKNOWN, UNDER16])
          await expectRefused(
            direct(
              "native_profile_correct",
              [user, "Changed", `changed_${user}`, "x"],
              ["int", "text", "text", "text"]
            )
          );
        expect(await snapshot()).toBe(before);
      });

      it("moderation refuses a cross-space source post or case subject, and a deletion never happens", async () => {
        const before = await snapshot();
        const audits = await auditCount();
        for (const caseId of [
          CASE_ADULT_POST_IN_TEEN,
          CASE_TEEN_SUBJECT_IN_ADULT,
          CASE_UNKNOWN_SUBJECT,
        ]) {
          const circle = Number(
            await scalar(
              `SELECT "circleId" AS v FROM circles_app."moderationCases" WHERE id=$1`,
              [caseId]
            )
          );
          await expectRefused(
            direct(
              "native_moderation_resolve",
              [circle, caseId, "remove"],
              ["int", "int", "text"]
            )
          );
        }
        expect(await snapshot()).toBe(before);
        expect(await auditCount()).toBe(audits);
        expect(
          await scalar(
            `SELECT count(*)::int AS v FROM circles_app.posts WHERE id=$1`,
            [POST_ADULT_IN_TEEN]
          )
        ).toBe(1);
      });

      it("force-ending refuses a stream whose host or circle space is not established", async () => {
        const before = await snapshot();
        for (const stream of [STREAM_ADULT_HOST_IN_TEEN, STREAM_UNKNOWN_HOST])
          await expectRefused(
            direct("native_stream_force_end", [stream], ["int"])
          );
        expect(await snapshot()).toBe(before);
      });

      it("the same actions still succeed for a same-space target", async () => {
        await direct(
          "native_membership_approve",
          [ADULT_CIRCLE, ADULT],
          ["int", "int"]
        );
        expect(await roleOf(ADULT_CIRCLE, ADULT)).toBe("member");
        await direct(
          "native_membership_role",
          [TEEN_CIRCLE, TEEN, "moderator"],
          ["int", "int", "text"]
        );
        expect(await roleOf(TEEN_CIRCLE, TEEN)).toBe("moderator");
        await direct(
          "native_circle_pin",
          [TEEN_CIRCLE, POST_TEEN_IN_TEEN],
          ["int", "int"]
        );
        await direct(
          "native_circle_home",
          [TEEN_CIRCLE, "Welcome", JSON.stringify(["Be kind"])],
          ["int", "text", "jsonb"]
        );
        await direct(
          "native_profile_correct",
          [TEEN, "Guard Teen", "guard_teen", "Corrected"],
          ["int", "text", "text", "text"]
        );
        await direct("native_stream_force_end", [STREAM_TEEN], ["int"]);
        expect(
          await scalar(
            `SELECT status AS v FROM circles_app.streams WHERE id=$1`,
            [STREAM_TEEN]
          )
        ).toBe("ended");
        await direct(
          "native_moderation_resolve",
          [TEEN_CIRCLE, CASE_CLEAN, "keep"],
          ["int", "int", "text"]
        );
        expect(
          await scalar(
            `SELECT status AS v FROM circles_app."moderationCases" WHERE id=$1`,
            [CASE_CLEAN]
          )
        ).toBe("kept");
      });

      it("keeps the sealed contract: one body per function, guard present, no new callables", async () => {
        const rows = (
          await q(
            `SELECT p.proname, position('age_space_guard' IN p.prosrc) > 0 AS guarded,
                  has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
                  has_function_privilege('circles_admin_runtime', p.oid, 'EXECUTE') AS runtime_exec
             FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'circles_admin' AND p.proname LIKE 'native\\_%' ESCAPE '\\'`
          )
        ).rows;
        expect(rows).toHaveLength(12);
        for (const row of rows) {
          expect(row.public_exec).toBe(false);
          if (
            [
              "native_require_actor",
              "native_append_audit",
              "native_assert_replay",
            ].includes(row.proname)
          )
            continue;
          expect(row.guarded).toBe(true);
          expect(row.runtime_exec).toBe(true);
        }
      });
    });

    describe("server paths agree with the database", () => {
      it("the server refuses a cross-space approval with 403 and no effect", async () => {
        const before = await roleOf(ADULT_CIRCLE, TEEN);
        await expect(
          executeNativeAction(
            runtime,
            actor,
            {
              type: "membership.approve",
              circleId: String(ADULT_CIRCLE),
              userId: String(TEEN),
              note: "Server guard database test",
            },
            randomUUID()
          )
        ).rejects.toMatchObject({ status: 403 });
        expect(await roleOf(ADULT_CIRCLE, TEEN)).toBe(before);
      });

      it("a user's post and circle counts never include the other space", async () => {
        clearSourceReadinessCache(runtime);
        const users = await loadDataPage(runtime, actor, {
          table: "users",
          q: "Guard",
          limit: "50",
        });
        const byId = new Map(users.rows.map(row => [Number(row.id), row]));
        // Only established-space people are listed.
        expect([...byId.keys()].sort((a, b) => a - b)).toEqual([
          OP_USER,
          TEEN,
          ADULT,
        ]);
        // TEEN wrote POST_TEEN_IN_TEEN (teen circle) and POST_TEEN_IN_ADULT (adult
        // circle); only the first is in the teen's own space.
        expect(Number(byId.get(TEEN)?.postCount)).toBe(1);
        // TEEN belongs to a teen circle (counted) and a pending adult circle (not).
        expect(Number(byId.get(TEEN)?.circleCount)).toBe(1);
        // ADULT: POST_ADULT_IN_ADULT counts; POST_ADULT_IN_TEEN does not.
        expect(Number(byId.get(ADULT)?.postCount)).toBe(1);
        expect(Number(byId.get(ADULT)?.circleCount)).toBe(1);
      });
    });
  }
);
