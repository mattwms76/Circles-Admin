// Author: Grok
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Client, Pool } from "pg";
import {
  checkReviewHandoffStorage,
  loadReviewHandoffs,
  updateReviewHandoff,
} from "../server/admin/review-handoffs";
import {
  createDurableAdminSession,
  fingerprintSessionId,
} from "../server/admin/store";
import type { AdminIdentity } from "../server/admin/types";

type Outcome = Awaited<ReturnType<typeof updateReviewHandoff>>;
type BoundSession = {
  actor: AdminIdentity;
  providerSessionId: ReturnType<typeof randomUUID>;
};
type State = {
  primary: BoundSession;
  second: BoundSession | null;
  requestId: string;
  outcome: Outcome;
  original: Array<Record<string, unknown>>;
};
type ClaimInput = { circleId: string; caseId: string; action: "claim" };
type OriginContext = {
  owner: Pool;
  runtime: Pool;
  provider: Client;
  check: (label: string, work: () => Promise<void>) => Promise<void>;
  circleId: number;
  foreignCircleId: number;
  caseId: number;
  triggerCaseId: number;
  moderatorAUserId: number;
  moderatorA: AdminIdentity;
  moderatorB: AdminIdentity;
  validMutator: AdminIdentity;
  providerUserIds: string[];
  claimInput: (caseId?: number) => ClaimInput;
  resetCase: () => Promise<void>;
  heldRow: () => Promise<Array<Record<string, unknown>>>;
  startSelfClaim: (second: boolean) => Promise<State>;
  newBoundSession: (
    actor: AdminIdentity,
    authUserId: string
  ) => Promise<BoundSession>;
  failures: Array<{
    label: string;
    invalidate: (session: BoundSession) => Promise<void>;
  }>;
  expectStatus: (work: () => Promise<unknown>, status: number) => Promise<void>;
  auditRows: (
    actor: AdminIdentity,
    requestId: string
  ) => Promise<Array<Record<string, unknown>>>;
};

/** Only a subroutine of the owned, finite socket/PID-checked PG17 rehearsal. */
export async function runOriginChecks(c: OriginContext): Promise<void> {
  const {
    owner,
    runtime,
    provider,
    check,
    circleId,
    caseId,
    triggerCaseId,
    moderatorA,
    validMutator,
    claimInput,
    heldRow,
    startSelfClaim,
    failures,
    expectStatus,
    auditRows,
  } = c;
  const trigger = () =>
    updateReviewHandoff(
      runtime,
      validMutator,
      claimInput(triggerCaseId),
      randomUUID()
    );
  const putOrigin = async (origin: "legacy" | "assigned") => {
    await owner.query(
      "DELETE FROM circles_admin.review_handoffs WHERE case_id=$1",
      [caseId]
    );
    if (origin === "legacy") {
      await owner.query(
        `INSERT INTO circles_admin.review_handoffs(case_id,circle_id,assignee_operator_id,claimed_at)
        VALUES($1,$2,$3::uuid,'2026-01-02T03:04:05Z')`,
        [caseId, circleId, moderatorA.operatorId]
      );
    } else {
      const result = await updateReviewHandoff(
        runtime,
        validMutator,
        {
          circleId: String(circleId),
          caseId: String(caseId),
          action: "assign",
          assigneeOperatorId: moderatorA.operatorId,
        },
        randomUUID()
      );
      assert.equal(result.item.claimOrigin, "assigned");
    }
    assert.equal((await heldRow())[0]?.claim_origin, origin);
  };

  await check(
    "G12: exact origin/column/default/validated constraint/helper/ACL catalog rejects drift",
    async () => {
      const drift = [
        `ALTER TABLE circles_admin.review_handoffs DROP COLUMN claim_origin`,
        `ALTER TABLE circles_admin.review_handoffs ALTER COLUMN claim_origin DROP NOT NULL`,
        `ALTER TABLE circles_admin.review_handoffs ALTER COLUMN claim_origin SET DEFAULT 'self'`,
        `ALTER TABLE circles_admin.review_handoffs DROP CONSTRAINT review_handoffs_claim_origin_check`,
        `ALTER TABLE circles_admin.review_handoffs DROP CONSTRAINT review_handoffs_claim_origin_check;
       ALTER TABLE circles_admin.review_handoffs ADD CONSTRAINT review_handoffs_claim_origin_check CHECK(claim_origin IN ('legacy','self','assigned')) NOT VALID`,
        `ALTER TABLE circles_admin.review_handoffs DROP CONSTRAINT review_handoffs_claim_origin_check;
       ALTER TABLE circles_admin.review_handoffs ADD CONSTRAINT review_handoffs_claim_origin_check CHECK(claim_origin IN ('legacy','self','assigned','invented'))`,
        `ALTER TABLE circles_admin.review_handoffs ADD CONSTRAINT fixture_extra CHECK(case_id>0)`,
        `ALTER TABLE circles_admin.review_handoffs ADD COLUMN fixture_extra text`,
        `GRANT SELECT(claim_origin) ON circles_admin.review_handoffs TO authenticated`,
        `GRANT DELETE ON circles_admin.review_handoffs TO PUBLIC`,
        `GRANT INSERT ON circles_admin.review_handoffs TO circles_admin_runtime WITH GRANT OPTION`,
        `CREATE OR REPLACE FUNCTION circles_admin.review_handoff_has_valid_provider_session(p_operator_id uuid)
       RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT true'`,
        `ALTER FUNCTION circles_admin.review_handoff_has_valid_provider_session(uuid) VOLATILE`,
        `ALTER FUNCTION circles_admin.review_handoff_has_valid_provider_session(uuid) SET search_path=pg_catalog,circles_admin`,
        `GRANT EXECUTE ON FUNCTION circles_admin.review_handoff_has_valid_provider_session(uuid) TO PUBLIC`,
        `GRANT EXECUTE ON FUNCTION circles_admin.review_assignee_name(uuid,integer,integer) TO authenticated`,
        `CREATE OR REPLACE FUNCTION circles_admin.review_assignee_name(p_operator_id uuid,p_circle_id integer,p_case_id integer)
       RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS 'SELECT ''wrong''::text'`,
      ];
      for (const sql of drift) {
        await owner.query("BEGIN");
        try {
          await owner.query(sql);
          assert.equal(await checkReviewHandoffStorage(owner), false, sql);
        } finally {
          await owner.query("ROLLBACK");
        }
      }
      assert.equal(await checkReviewHandoffStorage(runtime), true);
    }
  );

  await check(
    "G12: actual origin CHECK rejects unknown values and runtime cannot UPDATE origins",
    async () => {
      await startSelfClaim(false);
      await assert.rejects(
        () =>
          owner.query(
            "UPDATE circles_admin.review_handoffs SET claim_origin='invented' WHERE case_id=$1",
            [caseId]
          ),
        (error: unknown) =>
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "23514"
      );
      await assert.rejects(
        () =>
          runtime.query(
            "UPDATE circles_admin.review_handoffs SET claim_origin='assigned' WHERE case_id=$1",
            [caseId]
          ),
        (error: unknown) =>
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "42501"
      );
      assert.equal((await heldRow())[0]?.claim_origin, "self");
    }
  );

  for (const origin of ["assigned", "legacy"] as const) {
    for (const failure of failures) {
      await check(
        `G12: ${origin} survives sole-session ${failure.label}; invalid request actor still refused`,
        async () => {
          const state = await startSelfClaim(false);
          await putOrigin(origin);
          const before = await heldRow();
          await failure.invalidate(state.primary);
          const requestId = randomUUID();
          await expectStatus(
            () =>
              updateReviewHandoff(
                runtime,
                state.primary.actor,
                claimInput(),
                requestId
              ),
            403
          );
          assert.deepEqual(await auditRows(state.primary.actor, requestId), []);
          await trigger(); // NEW audited mutation commits same-circle cleanup.
          assert.deepEqual(await heldRow(), before);
          const view = await loadReviewHandoffs(runtime, validMutator, {
            circleId: String(circleId),
          });
          assert.equal(
            view.items.find(item => item.caseId === String(caseId))
              ?.claimOrigin,
            origin
          );
          await expectStatus(
            () =>
              updateReviewHandoff(
                runtime,
                validMutator,
                claimInput(),
                randomUUID()
              ),
            409
          );
          assert.deepEqual(await heldRow(), before);
          assert.deepEqual(
            (await auditRows(state.primary.actor, state.requestId))[0]
              ?.request_metadata,
            {
              version: 1,
              assigneeOperatorId: moderatorA.operatorId,
              outcome: state.outcome.item,
            }
          );
        }
      );
    }
  }

  await check(
    "G12: a live email second session cannot retain abandoned new self work",
    async () => {
      const state = await startSelfClaim(false);
      const fingerprint = fingerprintSessionId(randomUUID());
      await createDurableAdminSession(runtime, {
        fingerprint,
        operatorId: moderatorA.operatorId,
        appId: "circles-admin-review-handoff-rehearsal",
        expiresAt: new Date(Date.now() + 3_600_000),
      });
      await failures[0]!.invalidate(state.primary);
      assert.equal(
        (
          await owner.query(
            "SELECT circles_admin.supabase_session_allowed($1) AS allowed LIMIT 1",
            [fingerprint]
          )
        ).rows[0]?.allowed,
        true
      );
      assert.equal(
        (
          await owner.query(
            "SELECT circles_admin.review_handoff_has_valid_provider_session($1::uuid) AS alive LIMIT 1",
            [moderatorA.operatorId]
          )
        ).rows[0]?.alive,
        false
      );
      const result = await updateReviewHandoff(
        runtime,
        validMutator,
        claimInput(),
        randomUUID()
      );
      assert.equal(result.item.claimOrigin, "self");
      assert.equal(
        (await heldRow())[0]?.assignee_operator_id,
        validMutator.operatorId
      );
    }
  );

  await check(
    "G12: live provider binding with downgraded AAL does not retain self work",
    async () => {
      const state = await startSelfClaim(false);
      await provider.query(
        "UPDATE auth.sessions SET aal='aal1' WHERE id=$1::uuid",
        [state.primary.providerSessionId]
      );
      const outcome = await updateReviewHandoff(
        runtime,
        validMutator,
        claimInput(),
        randomUUID()
      );
      assert.equal(outcome.item.claimOrigin, "self");
      assert.equal(
        (await heldRow())[0]?.assignee_operator_id,
        validMutator.operatorId
      );
    }
  );

  for (const origin of ["self", "assigned", "legacy"] as const) {
    await check(
      `G12: ${origin} cannot retain revoked/demoted/unmapped/subject assignee or closed/moved source case`,
      async () => {
        const edges: Array<{
          invalidate: () => Promise<unknown>;
          restore: () => Promise<unknown>;
        }> = [
          {
            invalidate: () =>
              owner.query(
                "UPDATE circles_admin.operators SET status='revoked' WHERE id=$1::uuid",
                [moderatorA.operatorId]
              ),
            restore: () =>
              owner.query(
                "UPDATE circles_admin.operators SET status='active' WHERE id=$1::uuid",
                [moderatorA.operatorId]
              ),
          },
          {
            invalidate: () =>
              owner.query(
                "UPDATE circles_admin.operators SET role='analyst' WHERE id=$1::uuid",
                [moderatorA.operatorId]
              ),
            restore: () =>
              owner.query(
                "UPDATE circles_admin.operators SET role='moderator' WHERE id=$1::uuid",
                [moderatorA.operatorId]
              ),
          },
          {
            invalidate: () =>
              owner.query(
                `UPDATE circles_app.memberships SET role='member' WHERE "circleId"=$1 AND "userId"=$2`,
                [circleId, c.moderatorAUserId]
              ),
            restore: () =>
              owner.query(
                `UPDATE circles_app.memberships SET role='moderator' WHERE "circleId"=$1 AND "userId"=$2`,
                [circleId, c.moderatorAUserId]
              ),
          },
          {
            invalidate: () =>
              owner.query(
                "UPDATE circles_admin.operators SET open_id=$2 WHERE id=$1::uuid",
                [moderatorA.operatorId, `missing-${randomUUID()}`]
              ),
            restore: () =>
              owner.query(
                "UPDATE circles_admin.operators SET open_id=$2 WHERE id=$1::uuid",
                [moderatorA.operatorId, moderatorA.openId]
              ),
          },
          {
            invalidate: () =>
              owner.query(
                `UPDATE circles_app."moderationCases" SET "subjectUserId"=$2 WHERE id=$1`,
                [caseId, c.moderatorAUserId]
              ),
            restore: () =>
              owner.query(
                `UPDATE circles_app."moderationCases" SET "subjectUserId"=(SELECT "authorId" FROM circles_app.posts WHERE id="postId" LIMIT 1) WHERE id=$1`,
                [caseId]
              ),
          },
          {
            invalidate: () =>
              owner.query(
                `UPDATE circles_app."moderationCases" SET status='kept' WHERE id=$1`,
                [caseId]
              ),
            restore: () =>
              owner.query(
                `UPDATE circles_app."moderationCases" SET status='open' WHERE id=$1`,
                [caseId]
              ),
          },
          {
            invalidate: () =>
              owner.query(
                `UPDATE circles_app."moderationCases" SET "circleId"=$2 WHERE id=$1`,
                [caseId, c.foreignCircleId]
              ),
            restore: () =>
              owner.query(
                `UPDATE circles_app."moderationCases" SET "circleId"=$2 WHERE id=$1`,
                [caseId, circleId]
              ),
          },
        ];
        for (const edge of edges) {
          await startSelfClaim(false);
          if (origin !== "self") await putOrigin(origin);
          try {
            await edge.invalidate();
            await trigger();
            assert.deepEqual(await heldRow(), []);
          } finally {
            await edge.restore();
          }
        }
      }
    );
  }

  await check(
    "G12: provider mapping revocation invalidates requests/self retention but not source-qualified assigned work",
    async () => {
      const state = await startSelfClaim(false);
      await putOrigin("assigned");
      const before = await heldRow();
      try {
        await owner.query(
          "UPDATE circles_admin.auth_subjects SET status='revoked' WHERE operator_id=$1::uuid",
          [moderatorA.operatorId]
        );
        await expectStatus(
          () =>
            loadReviewHandoffs(runtime, state.primary.actor, {
              circleId: String(circleId),
            }),
          403
        );
        await trigger();
        assert.deepEqual(await heldRow(), before);
        await expectStatus(
          () =>
            updateReviewHandoff(
              runtime,
              validMutator,
              claimInput(),
              randomUUID()
            ),
          409
        );
      } finally {
        await owner.query(
          "UPDATE circles_admin.auth_subjects SET status='active' WHERE operator_id=$1::uuid",
          [moderatorA.operatorId]
        );
      }
    }
  );

  await check(
    "G12: assigned work self-refresh stays assigned; explicit release/reassign transitions only",
    async () => {
      const state = await startSelfClaim(false);
      await putOrigin("assigned");
      const before = await heldRow();
      const refreshed = await updateReviewHandoff(
        runtime,
        state.primary.actor,
        claimInput(),
        randomUUID()
      );
      assert.equal(refreshed.idempotent, true);
      assert.equal(refreshed.item.claimOrigin, "assigned");
      assert.deepEqual(await heldRow(), before);
      const assigned = await updateReviewHandoff(
        runtime,
        state.primary.actor,
        {
          circleId: String(circleId),
          caseId: String(caseId),
          action: "assign",
          assigneeOperatorId: validMutator.operatorId,
        },
        randomUUID()
      );
      assert.equal(assigned.item.claimOrigin, "assigned");
      assert.equal(
        (await heldRow())[0]?.assignee_operator_id,
        validMutator.operatorId
      );
      const released = await updateReviewHandoff(
        runtime,
        validMutator,
        { ...claimInput(), action: "release" },
        randomUUID()
      );
      assert.equal(released.item.claimOrigin, null);
      const next = await updateReviewHandoff(
        runtime,
        validMutator,
        claimInput(),
        randomUUID()
      );
      assert.equal(next.item.claimOrigin, "self");
    }
  );

  await check(
    "G12: legacy self-refresh stays legacy and immutable old audit outcome is explicitly classified",
    async () => {
      const state = await startSelfClaim(false);
      await putOrigin("legacy");
      const before = await heldRow();
      const refreshed = await updateReviewHandoff(
        runtime,
        state.primary.actor,
        claimInput(),
        randomUUID()
      );
      assert.equal(refreshed.item.claimOrigin, "legacy");
      assert.deepEqual(await heldRow(), before);
      const requestId = randomUUID();
      const digest = (await auditRows(state.primary.actor, state.requestId))[0]
        ?.request_digest;
      const legacyOutcome = {
        caseId: String(caseId),
        circleId: String(circleId),
        assigneeName: "Historical name",
        claimedByCurrentActor: true,
        claimedAt: "2026-01-02T03:04:05.000Z",
      };
      await owner.query(
        `INSERT INTO circles_admin.audit(id,actor_operator_id,actor_name,actor_role,request_id,action,target_kind,target_id,note,request_digest,request_metadata)
      VALUES($1::uuid,$2::uuid,$3,$4,$5::uuid,'review_handoff.claim','moderation_case',$6,'Immutable old audit',$7,$8::jsonb)`,
        [
          randomUUID(),
          moderatorA.operatorId,
          moderatorA.name,
          moderatorA.role,
          requestId,
          String(caseId),
          digest,
          JSON.stringify({
            version: 1,
            assigneeOperatorId: moderatorA.operatorId,
            outcome: legacyOutcome,
          }),
        ]
      );
      const auditBefore = await auditRows(state.primary.actor, requestId);
      const replay = await updateReviewHandoff(
        runtime,
        state.primary.actor,
        claimInput(),
        requestId
      );
      assert.deepEqual(replay.item, {
        ...legacyOutcome,
        claimOrigin: "legacy",
      });
      assert.deepEqual(
        await auditRows(state.primary.actor, requestId),
        auditBefore
      );
      assert.deepEqual(await heldRow(), before);
      const transitioned = await updateReviewHandoff(
        runtime,
        state.primary.actor,
        {
          circleId: String(circleId),
          caseId: String(caseId),
          action: "assign",
          assigneeOperatorId: validMutator.operatorId,
        },
        randomUUID()
      );
      assert.equal(transitioned.item.claimOrigin, "assigned");
    }
  );

  await check(
    "G12: missing source cases cascade all origins without changing another case or session/mapping",
    async () => {
      await startSelfClaim(false);
      const foreignCaseId = caseId + 1;
      await owner.query(
        "DELETE FROM circles_admin.review_handoffs WHERE case_id=$1",
        [foreignCaseId]
      );
      await owner.query(
        `INSERT INTO circles_admin.review_handoffs(case_id,circle_id,assignee_operator_id)
      VALUES($1,$2,$3::uuid)`,
        [foreignCaseId, c.foreignCircleId, moderatorA.operatorId]
      );
      const foreignBefore = (
        await owner.query(
          `SELECT case_id,circle_id,assignee_operator_id,claimed_at,claim_origin
      FROM circles_admin.review_handoffs WHERE case_id=$1 LIMIT 1`,
          [foreignCaseId]
        )
      ).rows;
      const sessionsBefore = (
        await owner.query(
          `SELECT fingerprint,operator_id,app_id,expires_at,revoked_at,auth_provider
      FROM circles_admin.sessions WHERE operator_id=ANY($1::uuid[]) ORDER BY fingerprint LIMIT 500`,
          [[moderatorA.operatorId, validMutator.operatorId]]
        )
      ).rows;
      const mappingsBefore = (
        await owner.query(
          `SELECT auth_user_id,operator_id,status FROM circles_admin.auth_subjects
      WHERE operator_id=ANY($1::uuid[]) ORDER BY operator_id LIMIT 2`,
          [[moderatorA.operatorId, validMutator.operatorId]]
        )
      ).rows;
      for (const [index, origin] of ["self", "assigned", "legacy"].entries()) {
        const missingCaseId = caseId + 600 + index;
        await owner.query(
          `INSERT INTO circles_app.posts(id,"authorId","circleId",text,"mediaType")
           SELECT $1,p."authorId",p."circleId",'Synthetic deletion proof','text'
           FROM circles_app.posts p JOIN circles_app."moderationCases" source_case ON source_case."postId"=p.id
           WHERE source_case.id=$2 LIMIT 1`,
          [missingCaseId, caseId]
        );
        await owner.query(
          `INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId","reportCount",reasons)
        SELECT $1,"circleId",$1,$1,"subjectUserId",1,'[]'::jsonb
        FROM circles_app."moderationCases" WHERE id=$2 LIMIT 1`,
          [missingCaseId, caseId]
        );
        await owner.query(
          `INSERT INTO circles_admin.review_handoffs(case_id,circle_id,assignee_operator_id,claim_origin)
        VALUES($1,$2,$3::uuid,$4)`,
          [missingCaseId, circleId, moderatorA.operatorId, origin]
        );
        await owner.query(
          `DELETE FROM circles_app."moderationCases" WHERE id=$1`,
          [missingCaseId]
        );
        assert.equal(
          (
            await owner.query(
              `SELECT count(*)::int AS total FROM circles_admin.review_handoffs
        WHERE case_id=$1 LIMIT 1`,
              [missingCaseId]
            )
          ).rows[0]?.total,
          0
        );
      }
      await trigger();
      assert.deepEqual(
        (
          await owner.query(
            `SELECT case_id,circle_id,assignee_operator_id,claimed_at,claim_origin
      FROM circles_admin.review_handoffs WHERE case_id=$1 LIMIT 1`,
            [foreignCaseId]
          )
        ).rows,
        foreignBefore
      );
      assert.deepEqual(
        (
          await owner.query(
            `SELECT fingerprint,operator_id,app_id,expires_at,revoked_at,auth_provider
      FROM circles_admin.sessions WHERE operator_id=ANY($1::uuid[]) ORDER BY fingerprint LIMIT 500`,
            [[moderatorA.operatorId, validMutator.operatorId]]
          )
        ).rows,
        sessionsBefore
      );
      assert.deepEqual(
        (
          await owner.query(
            `SELECT auth_user_id,operator_id,status FROM circles_admin.auth_subjects
      WHERE operator_id=ANY($1::uuid[]) ORDER BY operator_id LIMIT 2`,
            [[moderatorA.operatorId, validMutator.operatorId]]
          )
        ).rows,
        mappingsBefore
      );
    }
  );
}
