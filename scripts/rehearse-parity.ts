import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import {
  loadDataPage,
  sourceParityStatus,
  executeNativeAction,
} from "../server/admin/parity-service";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import type { AdminIdentity } from "../server/admin/types";
import type { NativeAction } from "../shared/parity";

const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal."))
  throw new Error("Only a disposable rehearsal socket is accepted.");
const appId = process.env.MANUS_PROJECT_ID ?? "";
if (process.env.REHEARSE_APP_BOUND_NATIVE !== "1" || !appId) {
  throw new Error(
    "The native source-parity rehearsal requires the app-bound PostgreSQL 17 fixture."
  );
}
const options = { host: socket, port: 55439, database: "postgres", max: 2 };
const owner = new Pool({ ...options, user: "postgres" });
const runtime = new Pool({ ...options, user: "circles_admin_runtime" });
let passed = 0;
const appBoundNativeContracts = [
  {
    name: "native_require_actor",
    successor: "uuid, text, text, text",
    legacy: "uuid, text, text",
    runtimeCallable: false,
  },
  {
    name: "native_profile_correct",
    successor:
      "uuid, text, text, text, uuid, text, text, integer, text, text, text",
    legacy: "uuid, text, text, uuid, text, text, integer, text, text, text",
    runtimeCallable: true,
  },
  {
    name: "native_circle_home",
    successor: "uuid, text, text, text, uuid, text, text, integer, text, jsonb",
    legacy: "uuid, text, text, uuid, text, text, integer, text, jsonb",
    runtimeCallable: true,
  },
  {
    name: "native_circle_pin",
    successor: "uuid, text, text, text, uuid, text, text, integer, integer",
    legacy: "uuid, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_membership_approve",
    successor: "uuid, text, text, text, uuid, text, text, integer, integer",
    legacy: "uuid, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_membership_role",
    successor:
      "uuid, text, text, text, uuid, text, text, integer, integer, text",
    legacy: "uuid, text, text, uuid, text, text, integer, integer, text",
    runtimeCallable: true,
  },
  {
    name: "native_membership_remove",
    successor: "uuid, text, text, text, uuid, text, text, integer, integer",
    legacy: "uuid, text, text, uuid, text, text, integer, integer",
    runtimeCallable: true,
  },
  {
    name: "native_moderation_resolve",
    successor:
      "uuid, text, text, text, uuid, text, text, integer, integer, text",
    legacy: "uuid, text, text, uuid, text, text, integer, integer, text",
    runtimeCallable: true,
  },
  {
    name: "native_stream_force_end",
    successor: "uuid, text, text, text, uuid, text, text, integer",
    legacy: "uuid, text, text, uuid, text, text, integer",
    runtimeCallable: true,
  },
  {
    name: "native_circle_home_read",
    successor: "uuid, text, text, text, integer",
    legacy: "uuid, text, text, integer",
    runtimeCallable: true,
  },
  {
    name: "native_assert_replay",
    successor: "uuid, text, text, text, text, integer, integer",
    legacy: "uuid, text, text, text, integer, integer",
    runtimeCallable: true,
  },
] as const;
async function check(label: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS ${label}`);
}
async function actorFor(openId: string): Promise<AdminIdentity> {
  const row = (
    await owner.query(
      `SELECT o.id AS operator_id,o.name,o.email,o.role,u.id::text AS user_id,u.role='admin' AS platform_admin FROM circles_admin.operators o JOIN circles_app.users u ON u."openId"=o.open_id WHERE o.open_id=$1 LIMIT 1`,
      [openId]
    )
  ).rows[0];
  assert(row);
  const fingerprint = fingerprintSessionId(randomUUID());
  const expiresAt = new Date(Date.now() + 3600000);
  await createDurableAdminSession(runtime, {
    fingerprint,
    operatorId: row.operator_id,
    appId,
    expiresAt,
  });
  return {
    id: row.user_id,
    operatorId: row.operator_id,
    name: row.name,
    email: row.email,
    role: row.role,
    openId,
    isPlatformAdmin: row.platform_admin,
    sessionFingerprint: fingerprint,
    expiresAt,
  };
}
try {
  await owner.query(`
    INSERT INTO circles_app.users(id,"openId",name,role) VALUES(4,'parity-pending','Pending Fixture','user'),(5,'parity-moderator','Scoped Fixture','user');
    INSERT INTO circles_app.users(id,"openId",name,role) SELECT n,'history-'||n,'Historical User '||n,'user' FROM generate_series(1000,1149) n;
    UPDATE circles_app.users SET name='Historical%Needle' WHERE id=1000;
    INSERT INTO circles_app.profiles(id,"userId",name,handle,bio,avatar,"ageSpace") SELECT n+10000,n,CASE WHEN n=1000 THEN 'Historical%Needle' ELSE 'Historical User '||n END,'history_'||n,'','','adult' FROM generate_series(1000,1149) n;
    INSERT INTO circles_app.profiles(id,"userId",name,handle,bio,avatar) VALUES(104,4,'Pending Fixture','pending_fixture','Original biography',''),(105,5,'Scoped Fixture','scoped_fixture','Scoped biography','');
    INSERT INTO circles_app.circles(id,"ownerId",name,description,category,privacy,"welcomeMessage",rules) VALUES(10,1,'Parity Circle','Synthetic circle','Books','public','Original welcome','["Be kind"]'),(11,1,'Parity Private','Synthetic private circle','Books','private','','[]');
    INSERT INTO circles_app.memberships("circleId","userId",role) VALUES(10,1,'owner'),(10,4,'pending'),(10,5,'moderator'),(11,1,'owner');
    INSERT INTO circles_app.posts(id,"authorId","circleId",text,"mediaType") VALUES(11,2,10,'Native moderation fixture','text'),(12,2,11,'Protected fixture','text'),(13,2,10,'Blank keep moderation fixture','text'),(14,2,10,'Blank remove moderation fixture','text'),(15,1,10,'Self review moderation fixture','text');
    INSERT INTO circles_app.comments("postId","authorId",text) VALUES(11,4,'Cascading comment fixture'),(14,4,'Blank-note cascading comment fixture');
    INSERT INTO circles_app.reactions("postId","userId") VALUES(11,4);
    UPDATE circles_app.circles SET "pinnedPostId"=11 WHERE id=10;
    INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId","reportCount",reasons) VALUES(101,10,11,11,2,1,'[{"reason":"Fixture reason","count":1}]'),(102,10,13,13,2,1,'[{"reason":"Blank keep fixture","count":1}]'),(103,10,14,14,2,1,'[{"reason":"Blank remove fixture","count":1}]'),(104,10,15,15,1,1,'[{"reason":"Self review fixture","count":1}]'),(201,11,12,12,2,1,'[{"reason":"Foreign circle fixture","count":1}]');
    INSERT INTO circles_app."liveViewers"("streamId","userId","lastSeenAt") VALUES(1,4,now()),(1,5,now()-interval '2 minutes');
    INSERT INTO circles_app."activeHostLeases"("hostId","streamId","lastHeartbeatAt") VALUES(2,1,now());
    INSERT INTO circles_app."liveSignals"("streamId","fromId",kind,payload) VALUES(1,2,'offer','synthetic-signaling-payload');
  `);
  await owner.query(
    `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES($1,'Scoped Fixture','scoped@example.com','parity-moderator','moderator')`,
    [randomUUID()]
  );
  const actor = await actorFor("rehearsal-owner");
  const moderator = await actorFor("parity-moderator");
  const analyst = await actorFor("rehearsal-analyst");
  const diagnosticPool = {
    query: runtime.query.bind(runtime),
    connect: async () => {
      const client = await runtime.connect();
      return {
        query: async (sql: string, values?: readonly unknown[]) => {
          try {
            return await client.query(sql, values as unknown[]);
          } catch (error) {
            const pg = error as {
              code?: string;
              message?: string;
              where?: string;
            };
            console.error(
              "ISOLATED SQL DIAGNOSTIC",
              pg.code,
              pg.message,
              pg.where
            );
            throw error;
          }
        },
        release: () => client.release(),
      };
    },
  };
  const run = (action: NativeAction, requestId = randomUUID(), a = actor) =>
    executeNativeAction(diagnosticPool, a, action, requestId);
  const membershipId = String(
    (
      await owner.query(
        `SELECT id FROM circles_app.memberships WHERE "circleId"=10 AND "userId"=4 LIMIT 1`
      )
    ).rows[0].id
  );
  const profileId = String(
    (
      await owner.query(
        `SELECT id FROM circles_app.profiles WHERE "userId"=4 LIMIT 1`
      )
    ).rows[0].id
  );

  await check(
    "004 installs only exact app-bound native successors and removes each legacy input signature",
    async () => {
      for (const contract of appBoundNativeContracts) {
        const result = await owner.query(
          `SELECT to_regprocedure($1)::text AS successor,
                  to_regprocedure($2)::text AS legacy,
                  (SELECT count(*)::int
                     FROM pg_catalog.pg_proc p
                     JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname='circles_admin' AND p.proname=$3) AS overload_count,
                  has_function_privilege('circles_admin_runtime',to_regprocedure($1),'EXECUTE') AS runtime_execute,
                  has_function_privilege('public',to_regprocedure($1),'EXECUTE') AS public_execute`,
          [
            `circles_admin.${contract.name}(${contract.successor})`,
            `circles_admin.${contract.name}(${contract.legacy})`,
            contract.name,
          ]
        );
        const row = result.rows[0];
        assert(row?.successor, `${contract.name} successor must exist`);
        assert.equal(
          Number(row?.overload_count),
          1,
          `${contract.name} may not retain an overload`
        );
        assert.equal(
          row?.legacy,
          null,
          `${contract.name} legacy input signature must be absent`
        );
        assert.equal(
          row?.runtime_execute,
          contract.runtimeCallable,
          `${contract.name} runtime EXECUTE contract differs`
        );
        assert.equal(
          row?.public_execute,
          false,
          `${contract.name} must not be PUBLIC callable`
        );
      }
    }
  );
  await check(
    "foreign application IDs fail before native source or audit effects",
    async () => {
      const before = await owner.query(
        `SELECT c."welcomeMessage",count(a.id)::int AS audit_count
           FROM circles_app.circles c
           LEFT JOIN circles_admin.audit a ON true
          WHERE c.id=10
          GROUP BY c."welcomeMessage"`
      );
      await assert.rejects(
        runtime.query(
          `SELECT circles_admin.native_circle_home($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,10,$8::text,$9::jsonb)`,
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            `foreign-${appId}`,
            randomUUID(),
            "a".repeat(64),
            "Foreign application must not write fixture state",
            "Unsafe foreign application home",
            JSON.stringify(["Unsafe foreign application rule"]),
          ]
        )
      );
      const after = await owner.query(
        `SELECT c."welcomeMessage",count(a.id)::int AS audit_count
           FROM circles_app.circles c
           LEFT JOIN circles_admin.audit a ON true
          WHERE c.id=10
          GROUP BY c."welcomeMessage"`
      );
      assert.deepEqual(after.rows[0], before.rows[0]);
    }
  );
  await check(
    "27-table source readiness and least-privilege native grants",
    async () => {
      const retired = (
        await owner.query(
          `SELECT to_regprocedure('circles_admin.native_report_review_allowed(uuid,text,text,integer)') IS NULL AS absent,
         has_any_column_privilege('circles_admin_native_executor','circles_app.reports','SELECT') AS reporter_read`
        )
      ).rows[0];
      assert.equal(retired.absent, true);
      assert.equal(retired.reporter_read, false);
      await assert.rejects(
        runtime.query(
          "SELECT circles_admin.native_report_review_allowed($1::uuid,$2,$3,1)",
          [actor.operatorId, actor.openId, actor.sessionFingerprint]
        )
      );
      const status = await sourceParityStatus(runtime, actor);
      assert.equal(status.tableCount, 27);
      assert.equal(status.ready, true, status.issues.join("; "));
      assert.equal(status.sourceWritesReady, true, status.issues.join("; "));
      await assert.rejects(
        runtime.query(`SELECT payload FROM circles_app."liveSignals" LIMIT 1`)
      );
      await assert.rejects(
        runtime.query(`SELECT text FROM circles_app.messages LIMIT 1`)
      );
      await assert.rejects(
        runtime.query(`UPDATE circles_app.users SET role='admin' WHERE id=4`)
      );
      await assert.rejects(
        runtime.query(
          `UPDATE circles_app."moderationActions" SET note='Tampered'`
        )
      );
    }
  );
  await check(
    "server search and pagination beyond the old 100-record snapshot",
    async () => {
      const page = await loadDataPage(runtime, actor, {
        table: "users",
        offset: "125",
        limit: "25",
        q: "",
      });
      assert(page.total !== null && page.total > 150);
      assert.equal(page.offset, 125);
      assert(page.rows.length > 0);
      assert(!page.fields.includes("openId"));
      const search = await loadDataPage(runtime, actor, {
        table: "users",
        offset: "0",
        limit: "25",
        q: "Historical%Needle",
      });
      assert.equal(search.total, 1);
      assert.equal(String(search.rows[0].id), "1000");
    }
  );
  await check("protected tables and source scopes fail closed", async () => {
    await assert.rejects(
      loadDataPage(runtime, actor, {
        table: "messages",
        offset: "0",
        limit: "25",
        q: "",
      })
    );
    await assert.rejects(
      loadDataPage(runtime, actor, { table: "memberships", limit: "25" })
    );
    await assert.rejects(
      loadDataPage(runtime, analyst, {
        table: "memberships",
        scope: "10",
        limit: "25",
      })
    );
    await assert.rejects(
      loadDataPage(runtime, moderator, {
        table: "moderationCases",
        scope: "11",
        limit: "25",
      })
    );
  });
  await check(
    "public profile correction preserves onboarding and media fields",
    async () => {
      const before = (
        await owner.query(
          `SELECT interests,"onboardingStep","onboardingCompletedAt",avatar,cover FROM circles_app.profiles WHERE id=$1 LIMIT 1`,
          [profileId]
        )
      ).rows[0];
      await run({
        type: "profile.correct",
        id: "4",
        value: {
          name: "Corrected Fixture",
          handle: "corrected_fixture",
          bio: "Corrected public biography",
        },
        note: "Verified support correction fixture",
      });
      const after = (
        await owner.query(
          `SELECT interests,"onboardingStep","onboardingCompletedAt",avatar,cover FROM circles_app.profiles WHERE id=$1 LIMIT 1`,
          [profileId]
        )
      ).rows[0];
      assert.deepEqual(after, before);
      await assert.rejects(
        run({
          type: "profile.correct",
          id: "1",
          value: { name: "Unsafe", handle: "unsafe", bio: "Unsafe" },
          note: "Protected target attempt fixture",
        })
      );
    }
  );
  await check(
    "direct native profile correction matches ECMAScript trim and UTF-16 limits",
    async () => {
      await run({
        type: "profile.correct",
        id: "4",
        value: {
          name: `\uFEFF${"😀".repeat(60)}\u00A0`,
          handle: " @A ",
          bio: "😀".repeat(1000),
        },
        note: "Parser to native minimum handle fixture",
      });
      const canonicalMinimum = (
        await owner.query(
          'SELECT name,handle,bio FROM circles_app.profiles WHERE "userId"=4 LIMIT 1'
        )
      ).rows[0];
      assert.equal(canonicalMinimum.handle, "a");
      assert.equal(canonicalMinimum.name, "😀".repeat(60));
      assert.equal(canonicalMinimum.bio, "😀".repeat(1000));
      const directProfileCorrect = async (
        value: { name: string; handle: string; bio: string },
        requestId = randomUUID()
      ) =>
        runtime.query(
          `SELECT circles_admin.native_profile_correct($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,4,$8::text,$9::text,$10::text)`,
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            appId,
            requestId,
            "f".repeat(64),
            "Direct native profile boundary fixture",
            value.name,
            value.handle,
            value.bio,
          ]
        );
      const ecmascriptTrimCharacters = [
        "\u0009",
        "\u000a",
        "\u000b",
        "\u000c",
        "\u000d",
        "\u0020",
        "\u00a0",
        "\u1680",
        "\u2000",
        "\u2001",
        "\u2002",
        "\u2003",
        "\u2004",
        "\u2005",
        "\u2006",
        "\u2007",
        "\u2008",
        "\u2009",
        "\u200a",
        "\u2028",
        "\u2029",
        "\u202f",
        "\u205f",
        "\u3000",
        "\ufeff",
      ];
      for (const whitespace of ecmascriptTrimCharacters) {
        await directProfileCorrect({
          name: `${whitespace}Source boundary${whitespace}`,
          handle: `${whitespace}@A${whitespace}`,
          bio: `${whitespace}Source bio${whitespace}`,
        });
        const stored = (
          await owner.query(
            `SELECT name,handle,bio FROM circles_app.profiles WHERE "userId"=4 LIMIT 1`
          )
        ).rows[0];
        assert.deepEqual(stored, {
          name: "Source boundary",
          handle: "a",
          bio: "Source bio",
        });
      }
      const astral = "😀";
      await directProfileCorrect({
        name: astral.repeat(60),
        handle: "@Astral_60",
        bio: astral.repeat(1000),
      });
      const acceptedBoundary = (
        await owner.query(
          `SELECT name,handle,bio FROM circles_app.profiles WHERE "userId"=4 LIMIT 1`
        )
      ).rows[0];
      assert.equal(acceptedBoundary.name, astral.repeat(60));
      assert.equal(acceptedBoundary.handle, "astral_60");
      assert.equal(acceptedBoundary.bio, astral.repeat(1000));
      await assert.rejects(
        directProfileCorrect({
          name: astral.repeat(61),
          handle: "name_overflow",
          bio: "",
        })
      );
      await assert.rejects(
        directProfileCorrect({
          name: "Bio boundary",
          handle: "bio_overflow",
          bio: astral.repeat(1001),
        })
      );
      for (const rawHandle of ["@@a", "é", "a", "a".repeat(49)]) {
        await assert.rejects(
          directProfileCorrect({
            name: "Invalid raw handle",
            handle: rawHandle,
            bio: "",
          })
        );
      }
      await directProfileCorrect({
        name: "Blank bio",
        handle: "blank_bio",
        bio: "\u00a0\ufeff",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT bio FROM circles_app.profiles WHERE "userId"=4 LIMIT 1`
          )
        ).rows[0].bio,
        ""
      );
    }
  );
  await check(
    "circle home and pin updates remain independent with same-parent checks",
    async () => {
      const directHome = (welcome: string, rules: string[]) =>
        runtime.query(
          "SELECT circles_admin.native_circle_home($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,10,$8::text,$9::jsonb)",
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            appId,
            randomUUID(),
            "e".repeat(64),
            "Direct Home normalization fixture",
            welcome,
            JSON.stringify(rules),
          ]
        );
      for (const whitespace of [
        "\u00a0",
        "\ufeff",
        "\u1680",
        "\u2003",
        "\u2028",
        "\u2029",
        "\u202f",
        "\u205f",
        "\u3000",
        "\r",
        "\n",
      ]) {
        await directHome(`${whitespace}Hello${whitespace}`, [
          `${whitespace}Keep kind${whitespace}`,
        ]);
        const actual = (
          await owner.query(
            'SELECT "welcomeMessage",rules FROM circles_app.circles WHERE id=10 LIMIT 1'
          )
        ).rows[0];
        assert.equal(actual.welcomeMessage, "Hello");
        assert.deepEqual(actual.rules, ["Keep kind"]);
      }
      await assert.rejects(
        directHome("Welcome", ["\u00a0\ufeff"]),
        /circle rule is invalid/
      );
      await assert.rejects(
        directHome("Welcome", ["Rule", "\u00a0RULE\ufeff"]),
        /circle rule is invalid/
      );
      await run({
        type: "circle.home",
        circleId: "10",
        value: {
          welcomeMessage: "A revised welcome",
          rules: ["Be kind", "Stay thoughtful"],
        },
        note: "Circle home correction fixture",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT "pinnedPostId" FROM circles_app.circles WHERE id=10 LIMIT 1`
          )
        ).rows[0].pinnedPostId,
        11
      );
      await assert.rejects(
        run({
          type: "circle.pin",
          circleId: "10",
          value: "12",
          note: "Foreign pin attempt fixture",
        })
      );
      await run({
        type: "circle.pin",
        circleId: "10",
        value: null,
        note: "Clear pinned post fixture",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT "welcomeMessage" FROM circles_app.circles WHERE id=10 LIMIT 1`
          )
        ).rows[0].welcomeMessage,
        "A revised welcome"
      );
      await run({
        type: "circle.pin",
        circleId: "10",
        value: "11",
        note: "Restore native pin fixture",
      });
    }
  );
  await check(
    "native membership approval preserves approval activity",
    async () => {
      await run({
        type: "membership.approve",
        circleId: "10",
        userId: "4",
        note: "Review pending applicant fixture",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT role FROM circles_app.memberships WHERE id=$1 LIMIT 1`,
            [membershipId]
          )
        ).rows[0].role,
        "member"
      );
      const count = (
        await owner.query(
          `SELECT count(*)::int AS n FROM circles_app."activityItems" WHERE "recipientId"=4 AND kind='membership_approved' LIMIT 1`
        )
      ).rows[0].n;
      assert.equal(count, 1);
      const ownerMembershipId = String(
        (
          await owner.query(
            `SELECT id FROM circles_app.memberships WHERE "circleId"=10 AND "userId"=1 LIMIT 1`
          )
        ).rows[0].id
      );
      assert.ok(ownerMembershipId);
      await assert.rejects(
        run({
          type: "membership.remove",
          circleId: "10",
          userId: "1",
          note: "Protected owner removal fixture",
        })
      );
    }
  );
  await check(
    "unequal membership IDs and moderator boundaries preserve the correct user",
    async () => {
      assert.notEqual(membershipId, "4");
      assert.equal(
        (
          await owner.query(
            `SELECT role FROM circles_app.memberships WHERE "circleId"=10 AND "userId"=5 LIMIT 1`
          )
        ).rows[0].role,
        "moderator"
      );
      await owner.query(
        `INSERT INTO circles_app.users(id,"openId",name,role) VALUES(6,'native-outsider','Outsider','user')`
      );
      const outsiderId = randomUUID();
      await owner.query(
        `INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES($1,'Outsider','outsider@example.test','native-outsider','moderator')`,
        [outsiderId]
      );
      const outsider: AdminIdentity = {
        ...moderator,
        id: "6",
        operatorId: outsiderId,
        openId: "native-outsider",
        sessionFingerprint: fingerprintSessionId(randomUUID()),
      };
      await createDurableAdminSession(runtime, {
        fingerprint: outsider.sessionFingerprint,
        operatorId: outsiderId,
        appId,
        expiresAt: outsider.expiresAt,
      });
      await assert.rejects(
        run(
          {
            type: "membership.remove",
            circleId: "10",
            userId: "4",
            note: "Outsider removal must fail",
          },
          randomUUID(),
          outsider
        )
      );
      const promote: NativeAction = {
        type: "membership.role",
        circleId: "10",
        userId: "4",
        value: "moderator",
        note: "Isolated owner promotion",
      };
      const receiptId = randomUUID();
      assert.equal((await run(promote, receiptId)).targetId, "4");
      assert.equal((await run(promote, receiptId)).targetId, "4");
      await assert.rejects(
        run(
          {
            type: "membership.remove",
            circleId: "10",
            userId: "4",
            note: "Peer moderator removal denied",
          },
          randomUUID(),
          moderator
        )
      );
      await run({ ...promote, value: "member" });
      await run(
        {
          type: "membership.remove",
          circleId: "10",
          userId: "4",
          note: "Authorized moderator removal",
        },
        randomUUID(),
        moderator
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app.memberships WHERE "circleId"=10 AND "userId"=4 LIMIT 1`
          )
        ).rows[0].n,
        0
      );
    }
  );
  await check(
    "CIR-PRIV-001 global directory/count denies private metadata even for platform admin; exact authorized circle remains readable",
    async () => {
      assert.equal(actor.isPlatformAdmin, true);
      const directory = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "",
        q: "",
        limit: "25",
        offset: "0",
      });
      assert(directory.rows.every(row => row.privacy === "public"));
      assert(!directory.rows.some(row => row.id === 11));
      const publicTotal = (
        await owner.query(
          `SELECT count(*)::int AS n FROM circles_app.circles WHERE privacy='public' LIMIT 1`
        )
      ).rows[0].n;
      assert.equal(directory.total, publicTotal);
      const privateSearch = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "",
        q: "Parity Private",
        limit: "25",
        offset: "0",
      });
      assert.deepEqual(privateSearch.rows, []);
      assert.equal(privateSearch.total, 0);
      const selected = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "11",
        q: "",
        limit: "25",
        offset: "0",
      });
      assert.equal(selected.total, 1);
      assert.equal(selected.rows.length, 1);
      assert.equal(selected.rows[0].id, 11);
      assert.equal(selected.rows[0].privacy, "private");
      await assert.rejects(
        loadDataPage(runtime, moderator, {
          table: "circles",
          scope: "11",
          q: "",
          limit: "25",
          offset: "0",
        }),
        error => (error as { status?: number }).status === 403
      );
      await assert.rejects(
        loadDataPage(runtime, moderator, {
          table: "circles",
          scope: "999999",
          q: "",
          limit: "25",
          offset: "0",
        }),
        error => (error as { status?: number }).status === 403
      );
      const privatePosts = await loadDataPage(runtime, actor, {
        table: "posts",
        scope: "",
        q: "Protected fixture",
        limit: "25",
        offset: "0",
      });
      assert.equal(privatePosts.total, 1);
      assert.equal(privatePosts.rows[0].id, 12);
    }
  );
  await check(
    "selected home fields and current scope gate reads and replay",
    async () => {
      const directory = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "",
        q: "",
        limit: "25",
        offset: "0",
      });
      assert(
        directory.rows.every(
          (row: Record<string, unknown>) => !Object.hasOwn(row, "rules")
        )
      );
      const selected = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "10",
        q: "",
        limit: "25",
        offset: "0",
      });
      assert(selected.fields.includes("rules"));
      assert.equal(
        selected.rows[0].welcomeMessage,
        (
          await owner.query(
            `SELECT "welcomeMessage" FROM circles_app.circles WHERE id=10 LIMIT 1`
          )
        ).rows[0].welcomeMessage
      );
      await owner.query(
        `UPDATE circles_app.circles SET "pinnedPostId"=12 WHERE id=10`
      );
      const foreignPinnedHome = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "10",
        q: "",
        limit: "25",
        offset: "0",
      });
      assert.equal(foreignPinnedHome.rows[0].pinnedPostId, null);
      await owner.query(
        `UPDATE circles_app.circles SET "pinnedPostId"=11 WHERE id=10`
      );
      const sameCirclePinnedHome = await loadDataPage(runtime, actor, {
        table: "circles",
        scope: "10",
        q: "",
        limit: "25",
        offset: "0",
      });
      assert.equal(sameCirclePinnedHome.rows[0].pinnedPostId, 11);
      await assert.rejects(
        loadDataPage(runtime, moderator, {
          table: "reports",
          scope: "1",
          q: "",
          limit: "25",
          offset: "0",
        })
      );
      const home: NativeAction = {
        type: "circle.home",
        circleId: "10",
        value: {
          welcomeMessage: "Welcome fixture",
          rules: ["É", "é", "😀".repeat(300)],
        },
        note: "Unicode source boundary fixture",
      };
      const receiptId = randomUUID();
      await run(home, receiptId, moderator);
      await assert.rejects(
        run({ ...home, value: { ...home.value, rules: ["😀".repeat(301)] } })
      );
      await owner.query(
        `UPDATE circles_app.memberships SET role='member' WHERE "circleId"=10 AND "userId"=5`
      );
      await assert.rejects(run(home, receiptId, moderator));
      await owner.query(
        `UPDATE circles_app.memberships SET role='moderator' WHERE "circleId"=10 AND "userId"=5`
      );
    }
  );
  await check(
    "native moderation accepts blank source notes and preserves final source history",
    async () => {
      const blankNote = " \u00a0\ufeff ";
      const keep: NativeAction = {
        type: "moderation.resolve",
        circleId: "10",
        id: "102",
        value: "keep",
        note: blankNote,
      };
      const keepRequestId = randomUUID();
      const keepFirst = await run(keep, keepRequestId);
      assert.equal(keepFirst.sourceApplied, true);
      assert.equal((await run(keep, keepRequestId)).idempotent, true);
      await assert.rejects(run({ ...keep, note: "Different final note" }));
      const kept = (
        await owner.query(
          `SELECT c.status,a.note,p.id AS post_id FROM circles_app."moderationCases" c JOIN circles_app."moderationActions" a ON a."caseId"=c.id LEFT JOIN circles_app.posts p ON p.id=c."postId" WHERE c.id=102 LIMIT 1`
        )
      ).rows[0];
      assert.equal(kept.status, "kept");
      assert.equal(kept.note, "");
      assert.equal(kept.post_id, 13);

      const remove: NativeAction = {
        type: "moderation.resolve",
        circleId: "10",
        id: "103",
        value: "remove",
        note: "Removed for harassment",
      };
      // Removal needs a written reason; a blank note is refused before any effect.
      await assert.rejects(run({ ...remove, note: blankNote }, randomUUID()), {
        status: 400,
      });
      const removed = await run(remove, randomUUID());
      assert.equal(removed.sourceApplied, true);
      const archived = (
        await owner.query(
          `SELECT post_id,post_text,decision_note,case_id FROM circles_admin.moderation_evidence_archive WHERE case_id=103`
        )
      ).rows;
      assert.equal(archived.length, 1);
      assert.equal(archived[0].post_id, 14);
      assert.equal(archived[0].decision_note, "Removed for harassment");
      assert.equal(archived[0].post_text.length > 0, true);
      await assert.rejects(
        owner.query(
          `UPDATE circles_admin.moderation_evidence_archive SET post_text='x' WHERE case_id=103`
        )
      );
      await assert.rejects(
        owner.query(
          `DELETE FROM circles_admin.moderation_evidence_archive WHERE case_id=103`
        )
      );
      const removedHistory = (
        await owner.query(
          `SELECT c.status,c."postId",a.note,(SELECT count(*)::int FROM circles_app.posts p WHERE p.id=14) AS post_count,(SELECT count(*)::int FROM circles_app.comments cm WHERE cm."postId"=14) AS comment_count FROM circles_app."moderationCases" c JOIN circles_app."moderationActions" a ON a."caseId"=c.id WHERE c.id=103 LIMIT 1`
        )
      ).rows[0];
      assert.equal(removedHistory.status, "removed");
      assert.equal(removedHistory.postId, null);
      assert.equal(removedHistory.note, "Removed for harassment");
      assert.equal(removedHistory.post_count, 0);
      assert.equal(removedHistory.comment_count, 0);
      await assert.rejects(
        run({
          type: "moderation.resolve",
          circleId: "10",
          id: "104",
          value: "keep",
          note: blankNote,
        })
      );
      await assert.rejects(
        run({
          type: "moderation.resolve",
          circleId: "10",
          id: "201",
          value: "keep",
          note: blankNote,
        })
      );
      await assert.rejects(
        runtime.query(
          `SELECT circles_admin.native_moderation_resolve($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,10,102,'keep')`,
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            appId,
            randomUUID(),
            "f".repeat(64),
            "x".repeat(501),
          ]
        )
      );
    }
  );
  await check(
    "sealed row-lock grants cannot alter identity metadata or leak raw locators",
    async () => {
      await assert.rejects(
        runtime.query(`SELECT media FROM circles_app.posts LIMIT 1`)
      );
      await assert.rejects(
        runtime.query(`SELECT "reporterId" FROM circles_app.reports LIMIT 1`)
      );
      const client = await owner.connect();
      try {
        await client.query(
          `BEGIN; GRANT circles_admin_native_executor TO postgres WITH SET TRUE, INHERIT FALSE; SET LOCAL ROLE circles_admin_native_executor`
        );
        await assert.rejects(
          client.query(
            `UPDATE circles_app.users SET "updatedAt"=now() WHERE id=2`
          )
        );
        await client.query("ROLLBACK");
      } finally {
        client.release();
      }
      const lockFacts = await owner.query(
        `SELECT pg_has_role('circles_admin_runtime','circles_admin_native_executor','MEMBER') AS member, has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') AS can_create LIMIT 1`
      );
      assert.equal(lockFacts.rows[0].member, false);
      assert.equal(lockFacts.rows[0].can_create, false);
    }
  );
  await check(
    "native moderation atomically preserves final action and cascade cleanup",
    async () => {
      const action: NativeAction = {
        type: "moderation.resolve",
        circleId: "10",
        id: "101",
        value: "remove",
        note: "Source moderation removal fixture",
      };
      const requestId = randomUUID();
      const first = await run(action, requestId);
      assert.equal(first.sourceApplied, true);
      assert.equal((await run(action, requestId)).idempotent, true);
      await assert.rejects(run({ ...action, value: "keep" }, requestId));
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app.posts WHERE id=11 LIMIT 1`
          )
        ).rows[0].n,
        0
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app.comments WHERE "postId"=11 LIMIT 1`
          )
        ).rows[0].n,
        0
      );
      assert.equal(
        (
          await owner.query(
            `SELECT status,"postId" FROM circles_app."moderationCases" WHERE id=101 LIMIT 1`
          )
        ).rows[0].status,
        "removed"
      );
      assert.equal(
        (
          await owner.query(
            `SELECT "pinnedPostId" FROM circles_app.circles WHERE id=10 LIMIT 1`
          )
        ).rows[0].pinnedPostId,
        null
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app."moderationActions" WHERE "caseId"=101 LIMIT 1`
          )
        ).rows[0].n,
        1
      );
      await assert.rejects(run({ ...action, value: "keep" }));
    }
  );
  await check(
    "force-ending source stream clears only its matching lease and signals",
    async () => {
      const liveViewersBefore = Number(
        (
          await owner.query(
            `SELECT count(*) AS n FROM circles_app."liveViewers" WHERE "streamId"=1 LIMIT 1`
          )
        ).rows[0].n
      );
      const forceEnd = {
        type: "stream.forceEnd",
        id: "1",
        note: "Terminate synthetic source broadcast",
      } as const;
      const requestId = randomUUID();
      assert.equal((await run(forceEnd, requestId)).sourceApplied, true);
      assert.equal((await run(forceEnd, requestId)).idempotent, true);
      await assert.rejects(
        run(
          { ...forceEnd, note: "Different force-end replay payload" },
          requestId
        )
      );
      assert.equal(
        (
          await owner.query(
            `SELECT status FROM circles_app.streams WHERE id=1 LIMIT 1`
          )
        ).rows[0].status,
        "ended"
      );
      assert.equal(
        (
          await owner.query(
            `SELECT count(*)::int AS n FROM circles_app."liveSignals" WHERE "streamId"=1 LIMIT 1`
          )
        ).rows[0].n,
        0
      );
      assert.equal(
        (
          await owner.query(
            `SELECT "streamId" FROM circles_app."activeHostLeases" WHERE "hostId"=2 LIMIT 1`
          )
        ).rows[0].streamId,
        null
      );
      assert.equal(
        Number(
          (
            await owner.query(
              `SELECT count(*) AS n FROM circles_app."liveViewers" WHERE "streamId"=1 LIMIT 1`
            )
          ).rows[0].n
        ),
        liveViewersBefore
      );
    }
  );
  await check(
    "force-end creates a missing lease and preserves a replacement lease",
    async () => {
      const liveViewersBefore = Number(
        (
          await owner.query(
            `SELECT count(*) AS n FROM circles_app."liveViewers" WHERE "streamId"=1 LIMIT 1`
          )
        ).rows[0].n
      );
      await owner.query(
        `UPDATE circles_app.streams SET status='live',"endedAt"=NULL,"readyAt"=now() WHERE id=1;
         DELETE FROM circles_app."activeHostLeases" WHERE "hostId"=2;
         INSERT INTO circles_app."liveSignals"("streamId","fromId",kind,payload) VALUES(1,2,'offer','missing-lease-signal');`
      );
      await run({
        type: "stream.forceEnd",
        id: "1",
        note: "Missing lease native force end fixture",
      });
      const createdThenClearedLease = (
        await owner.query(
          `SELECT "streamId","lastHeartbeatAt" FROM circles_app."activeHostLeases" WHERE "hostId"=2 LIMIT 1`
        )
      ).rows[0];
      assert(createdThenClearedLease);
      assert.equal(createdThenClearedLease.streamId, null);
      assert.equal(createdThenClearedLease.lastHeartbeatAt, null);
      assert.equal(
        (
          await owner.query(
            `SELECT status FROM circles_app.streams WHERE id=1 LIMIT 1`
          )
        ).rows[0].status,
        "ended"
      );
      assert.equal(
        Number(
          (
            await owner.query(
              `SELECT count(*) AS n FROM circles_app."liveSignals" WHERE "streamId"=1 LIMIT 1`
            )
          ).rows[0].n
        ),
        0
      );

      await owner.query(
        `INSERT INTO circles_app.streams(id,"hostId",title,"circleId",status,"readyAt") VALUES(2,2,'Replacement fixture stream',1,'live',now())
         ON CONFLICT (id) DO UPDATE SET status='live',"endedAt"=NULL,"readyAt"=now();
         UPDATE circles_app.streams SET status='live',"endedAt"=NULL,"readyAt"=now() WHERE id=1;
         UPDATE circles_app."activeHostLeases" SET "streamId"=2,"lastHeartbeatAt"=now() WHERE "hostId"=2;
         INSERT INTO circles_app."liveSignals"("streamId","fromId",kind,payload) VALUES(1,2,'offer','replacement-lease-signal');`
      );
      await run({
        type: "stream.forceEnd",
        id: "1",
        note: "Replacement lease native force end fixture",
      });
      assert.equal(
        (
          await owner.query(
            `SELECT "streamId" FROM circles_app."activeHostLeases" WHERE "hostId"=2 LIMIT 1`
          )
        ).rows[0].streamId,
        2
      );
      assert.equal(
        Number(
          (
            await owner.query(
              `SELECT count(*) AS n FROM circles_app."liveViewers" WHERE "streamId"=1 LIMIT 1`
            )
          ).rows[0].n
        ),
        liveViewersBefore
      );
      await assert.rejects(
        run({
          type: "stream.forceEnd",
          id: "999",
          note: "Missing stream native force-end fixture",
        })
      );
      await assert.rejects(
        run(
          {
            type: "stream.forceEnd",
            id: "1",
            note: "Source non-admin force-end fixture",
          },
          randomUUID(),
          moderator
        )
      );
      await assert.rejects(
        run(
          {
            type: "stream.forceEnd",
            id: "1",
            note: "Analyst force-end fixture",
          },
          randomUUID(),
          analyst
        )
      );
    }
  );
  await check(
    "force-end serializes with consumer-equivalent lease creation and heartbeat",
    async () => {
      await owner.query(
        `UPDATE circles_app.streams SET status='ended',"endedAt"=now() WHERE id=2;
         UPDATE circles_app.streams SET status='live',"endedAt"=NULL,"readyAt"=now() WHERE id=1;
         DELETE FROM circles_app."activeHostLeases" WHERE "hostId"=2;
         INSERT INTO circles_app."liveSignals"("streamId","fromId",kind,payload) VALUES(1,2,'offer','concurrent-lease-signal');`
      );
      const heartbeat = await owner.connect();
      const stopper = await runtime.connect();
      try {
        await heartbeat.query("BEGIN");
        await heartbeat.query(
          "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'"
        );
        await heartbeat.query(
          `INSERT INTO circles_app."activeHostLeases"("hostId") VALUES(2)
           ON CONFLICT ("hostId") DO UPDATE SET "hostId"=EXCLUDED."hostId"`
        );
        await heartbeat.query(
          `SELECT "hostId" FROM circles_app."activeHostLeases" WHERE "hostId"=2 FOR UPDATE`
        );
        await stopper.query("BEGIN");
        await stopper.query(
          "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'"
        );
        const stopperPid = Number(
          (await stopper.query("SELECT pg_backend_pid() AS pid")).rows[0].pid
        );
        const pendingEnd = stopper.query(
          `SELECT circles_admin.native_stream_force_end($1::uuid,$2::text,$3::text,$4::text,$5::uuid,$6::text,$7::text,1)`,
          [
            actor.operatorId,
            actor.openId,
            actor.sessionFingerprint,
            appId,
            randomUUID(),
            "f".repeat(64),
            "Concurrent native lifecycle rehearsal",
          ]
        );
        const waitDeadline = Date.now() + 1500;
        let blockedOnLease = false;
        while (Date.now() < waitDeadline) {
          blockedOnLease =
            Number(
              (
                await owner.query(
                  "SELECT cardinality(pg_blocking_pids($1)) AS n",
                  [stopperPid]
                )
              ).rows[0].n
            ) > 0;
          if (blockedOnLease) break;
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert(
          blockedOnLease,
          "Native force-end must be waiting for the mobile lease before heartbeat proceeds"
        );
        const pendingHeartbeat = heartbeat
          .query(`SELECT id FROM circles_app.streams WHERE id=1 FOR UPDATE`)
          .then(async () => {
            await heartbeat.query(
              `UPDATE circles_app.streams SET "lastHeartbeatAt"=now() WHERE id=1 AND status='live';
               UPDATE circles_app."activeHostLeases" SET "streamId"=1,"lastHeartbeatAt"=now() WHERE "hostId"=2`
            );
            await heartbeat.query("COMMIT");
          });
        await Promise.all([pendingEnd, pendingHeartbeat]);
        await stopper.query("COMMIT");
        assert.equal(
          (
            await owner.query(
              `SELECT status FROM circles_app.streams WHERE id=1`
            )
          ).rows[0].status,
          "ended"
        );
        assert.equal(
          (
            await owner.query(
              `SELECT "streamId" FROM circles_app."activeHostLeases" WHERE "hostId"=2`
            )
          ).rows[0].streamId,
          null
        );
        assert.equal(
          Number(
            (
              await owner.query(
                `SELECT count(*) AS n FROM circles_app."liveSignals" WHERE "streamId"=1`
              )
            ).rows[0].n
          ),
          0
        );
      } finally {
        await heartbeat.query("ROLLBACK").catch(() => {});
        await stopper.query("ROLLBACK").catch(() => {});
        heartbeat.release();
        stopper.release();
      }
    }
  );
  await check("revoked durable session rejects native writes", async () => {
    await owner.query(
      `UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint=$1`,
      [moderator.sessionFingerprint]
    );
    await assert.rejects(
      run(
        {
          type: "circle.home",
          circleId: "10",
          value: { welcomeMessage: "Unsafe", rules: [] },
          note: "Revoked session attempt fixture",
        },
        randomUUID(),
        moderator
      )
    );
  });
  console.log(
    `Completed ${passed} native source-parity PostgreSQL checks; only isolated synthetic data used.`
  );
} finally {
  await runtime.end();
  await owner.end();
}
