import { randomUUID, createHash } from "node:crypto";

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.keys(value)
      .sort()
      .map(
        key =>
          `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`
      )
      .join(",")}}`;
  }
  return JSON.stringify(value);
}
import type {
  AdminAction,
  AdminActor,
  AdminOperator,
  AdminSnapshot,
  AuditEntry,
  PlatformSettings,
} from "@shared/admin";
import { canAct } from "@shared/admin";
import { ENV } from "../_core/env";
import {
  getFeatureSettingsRequirements,
  isAdminEnforcementReady,
} from "./config";
import {
  FEATURE_SETTING_KEYS,
  readFeatureSettingsReadiness,
} from "./feature-settings-readiness";
import {
  readReportReviewThresholdReadiness,
  validReportReviewThreshold,
} from "./report-review-threshold";
import { reportThresholdAuthorityCapabilityIssues } from "./parity-capabilities";
import { inspectSourceParityStatus } from "./parity-service";
import { runtimeBoundaryIssues } from "./runtime-boundary";
import { STEP_UP_REQUIRED_MESSAGE } from "@shared/const";
import { maybeEmitSensitiveActionAlert } from "./audit-alerts";
import {
  notifySensitiveAdminAction,
  type SensitiveAdminActionEvent,
} from "./sensitive-actions";
import {
  isRetiredLiveAdminActionType,
  retiredLiveAdminActionMessage,
} from "./retired-actions";
import type {
  AdminActionResult,
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";
import { actionTarget, requiresMobileEnforcement } from "./validation";

/**
 * Payload digest that idempotent replay is bound to: sha256 of the action's
 * stable JSON. Bulk item request ids mix it in too, so a reused batch id with
 * different values never collides with the first request.
 */
export function actionFingerprint(action: AdminAction): string {
  return createHash("sha256").update(stableJson(action), "utf8").digest("hex");
}

const SNAPSHOT_LIMIT = 100;
const AUDIT_LIMIT = 200;
const DEFAULT_SETTINGS: PlatformSettings = {
  appName: "Circles",
  supportEmail: "",
  description: "",
  registrationsOpen: true,
  circleCreationEnabled: true,
  liveStreamingEnabled: true,
  maintenanceMode: false,
  maxUploadMb: 20,
  reportThreshold: 3,
};

type SnapshotIdentity = AdminActor & {
  /** The route supplies these trusted fields from the authenticated SDK actor. */
  operatorId?: string;
  sessionFingerprint?: string;
  isPlatformAdmin?: boolean;
};

type CurrentSnapshotOperator = {
  operatorId: string;
  name: string;
  openId: string;
  role: AdminActor["role"];
};

export class AdminServiceError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "AdminServiceError";
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function date(value: unknown): string {
  const parsed =
    value instanceof Date
      ? value
      : new Date(typeof value === "string" ? value : 0);
  return Number.isNaN(parsed.getTime())
    ? new Date(0).toISOString()
    : parsed.toISOString();
}

function operatorRoleRank(role: AdminActor["role"]): number {
  switch (role) {
    case "owner":
      return 4;
    case "admin":
      return 3;
    case "moderator":
      return 2;
    case "analyst":
      return 1;
  }
}

function settingsFrom(value: unknown, redactEmail: boolean): PlatformSettings {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return { ...DEFAULT_SETTINGS };
  const candidate = value as Partial<PlatformSettings>;
  return {
    appName: text(candidate.appName) || DEFAULT_SETTINGS.appName,
    supportEmail: redactEmail ? "" : text(candidate.supportEmail),
    description: text(candidate.description),
    registrationsOpen:
      typeof candidate.registrationsOpen === "boolean"
        ? candidate.registrationsOpen
        : true,
    circleCreationEnabled:
      typeof candidate.circleCreationEnabled === "boolean"
        ? candidate.circleCreationEnabled
        : true,
    liveStreamingEnabled:
      typeof candidate.liveStreamingEnabled === "boolean"
        ? candidate.liveStreamingEnabled
        : true,
    maintenanceMode:
      typeof candidate.maintenanceMode === "boolean"
        ? candidate.maintenanceMode
        : false,
    maxUploadMb: Number.isInteger(candidate.maxUploadMb)
      ? candidate.maxUploadMb!
      : 20,
    reportThreshold: Number.isInteger(candidate.reportThreshold)
      ? candidate.reportThreshold!
      : 3,
  };
}

async function rows(
  client: AdminQueryClient,
  sql: string,
  values: readonly unknown[] = []
) {
  return (await client.query(sql, values)).rows;
}

/** Application id the durable session was issued for, bound on every actor check. */
function currentAppId(): string {
  const appId = ENV.appId;
  if (!appId)
    throw new AdminServiceError(503, "Administrative service is unavailable");
  return appId;
}

function snapshotApplicationId(): string {
  const appId = ENV.appId;
  if (!appId)
    throw new AdminServiceError(503, "Administrative snapshot is unavailable");
  return appId;
}

function currentSnapshotRole(value: unknown): AdminActor["role"] | null {
  return ["owner", "admin", "moderator", "analyst"].includes(String(value))
    ? (value as AdminActor["role"])
    : null;
}

/**
 * Locks the current operator before its current durable session, matching the
 * operator-first writer order. Under READ COMMITTED, a revoke or role change
 * that commits while this query waits is visible to this fresh authorization
 * statement; a change that waits instead is serialized after the projection.
 */
async function requireCurrentSnapshotOperator(
  client: AdminQueryClient,
  actor: SnapshotIdentity,
  appId: string
): Promise<CurrentSnapshotOperator> {
  if (!actor.operatorId || !actor.openId || !actor.sessionFingerprint) {
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  }
  const current = await rows(
    client,
    `SELECT o.id::text AS operator_id, o.name, o.open_id, o.role
       FROM circles_admin.operators o
       JOIN circles_admin.sessions s ON s.operator_id = o.id
      WHERE o.id = $1::uuid
        AND o.open_id = $2
        AND s.fingerprint = $3
        AND s.app_id = $4
        AND o.status = 'active'
        AND s.revoked_at IS NULL
        AND s.expires_at > now()
      LIMIT 1
      -- A read projection only needs to prevent a concurrent revoke or role
      -- change from committing mid-read. FOR SHARE gives that while letting
      -- parallel tabs read concurrently; FOR UPDATE serialised every panel
      -- behind every other panel.
      FOR SHARE OF o, s`,
    [actor.operatorId, actor.openId, actor.sessionFingerprint, appId]
  );
  const row = current[0];
  const role = currentSnapshotRole(row?.role);
  if (!row || !role) {
    throw new AdminServiceError(
      403,
      "Administrative session is no longer authorized"
    );
  }
  return {
    operatorId: text(row.operator_id),
    name: text(row.name),
    openId: text(row.open_id),
    role,
  };
}

export async function loadAdminSnapshot(
  pool: AdminTransactionalPool,
  actor: SnapshotIdentity
): Promise<AdminSnapshot> {
  // This endpoint is an admin-local control-plane summary. It is deliberately
  // not a source projection or a source-readiness probe: scoped source reads
  // and native operations belong to the Mobile data workspace.
  const appId = snapshotApplicationId();
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query("SET LOCAL statement_timeout = '8s'");
    await client.query("SET LOCAL lock_timeout = '8s'");
    const current = await requireCurrentSnapshotOperator(client, actor, appId);
    const snapshot = await loadCurrentAdminSnapshot(client, actor, current);
    await client.query("COMMIT");
    return snapshot;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function loadCurrentAdminSnapshot(
  client: AdminQueryClient,
  actor: SnapshotIdentity,
  current: CurrentSnapshotOperator
): Promise<AdminSnapshot> {
  const canReadLocalOperators =
    current.role === "owner" || current.role === "admin";
  const canWriteLocalControlPlane = canReadLocalOperators;
  const teamRows = canReadLocalOperators
    ? await rows(
        client,
        `SELECT id::text, name, email, open_id, role, status, last_active_at FROM circles_admin.operators ORDER BY created_at ASC LIMIT $1`,
        [SNAPSHOT_LIMIT]
      )
    : [];
  const team: AdminOperator[] = teamRows.map(row => ({
    id: text(row.id),
    name: text(row.name),
    email: text(row.email),
    openId: text(row.open_id),
    role: text(row.role) as AdminOperator["role"],
    status: row.status === "active" ? "active" : "revoked",
    lastActiveAt: date(row.last_active_at),
  }));

  // Audit entry identifiers can themselves become correlation links. Analysts
  // receive no legacy summary rows; their dedicated audit route preserves the
  // same bounded-reader behavior.
  const auditRows =
    current.role === "analyst"
      ? []
      : await rows(
          client,
          `SELECT id::text,
            ${current.role === "moderator" ? "''::text" : "actor_name"} AS actor_name,
            actor_role, action, target_kind,
            ${current.role === "moderator" ? "''::text" : "target_id"} AS target_id,
            ${current.role === "moderator" ? "'Audit details are redacted'::text" : "note"} AS note,
            created_at
          FROM circles_admin.audit ORDER BY created_at DESC LIMIT $1`,
          [AUDIT_LIMIT]
        );
  const audit: AuditEntry[] = auditRows.map(row => ({
    id: text(row.id),
    actor: text(row.actor_name),
    actorRole: text(row.actor_role) as AuditEntry["actorRole"],
    action: text(row.action),
    target: text(row.target_kind),
    targetId: text(row.target_id),
    note: text(row.note),
    createdAt: date(row.created_at),
  }));
  const settingsRows = await rows(
    client,
    `SELECT value FROM circles_admin.settings WHERE singleton = true LIMIT 1`
  );
  const featureSettings = await readFeatureSettingsReadiness(
    client,
    getFeatureSettingsRequirements()
  );
  const thresholdReadiness = await readReportReviewThresholdReadiness(client);
  let thresholdAuthorityReady =
    thresholdReadiness.ready &&
    (await reportThresholdAuthorityCapabilityIssues(client)).length === 0;
  if (thresholdAuthorityReady) {
    const source = await inspectSourceParityStatus(client);
    thresholdAuthorityReady =
      source.ready && (await runtimeBoundaryIssues(client)).length === 0;
  }

  return {
    actor: {
      id: actor.id,
      name: current.name,
      role: current.role,
      openId: current.openId,
      operatorId: current.operatorId,
    },
    // These retained fields are an empty compatibility envelope for the app
    // shell. The source descriptor below makes their intentional absence
    // explicit; they are never a zero-row source overview.
    users: [],
    circles: [],
    posts: [],
    reports: [],
    streams: [],
    team,
    audit,
    settings: settingsFrom(settingsRows[0]?.value, !canReadLocalOperators),
    featureSettings: {
      ready: featureSettings.ready,
      contract: featureSettings.contract,
    },
    reportThresholdReadiness: {
      ready: thresholdAuthorityReady,
      contract: thresholdReadiness.contract,
    },
    analytics: [],
    // Do not invent source totals as zero-valued measurements.
    totals: null,
    connection: {
      mode: "live",
      ready: true,
      writesReady: canWriteLocalControlPlane,
      message: canWriteLocalControlPlane
        ? "Admin control plane connected. Role-approved local controls are available; source access is separate."
        : "Admin control plane connected. Your role has no local write access; source access is separate.",
    },
    source: {
      status: "unavailable",
      projection: "private-projection",
      readReady: false,
      writesReady: false,
      message:
        "This control-plane snapshot does not query, project, or assess source records. Use the Mobile data workspace for approved scoped source reads and native operations.",
      workspacePath: "/data",
    },
  };
}

async function requireTarget(
  _client: AdminQueryClient,
  action: AdminAction,
  _actor: AdminIdentity
): Promise<void> {
  // All remaining live control-plane actions target only local settings or
  // operators. report.resolve is retired before pool acquisition.
  switch (action.type) {
    case "settings.update":
    case "operator.save":
    case "operator.revoke":
      return;
  }
}

async function requireCurrentActionActor(
  client: AdminQueryClient,
  actor: AdminIdentity,
  action: AdminAction
): Promise<Record<string, unknown>> {
  const liveActor = await rows(
    client,
    `SELECT id::text, name, email, open_id, role, status, last_active_at FROM circles_admin.operators WHERE id = $1::uuid AND open_id = $2 AND status = 'active'
     AND EXISTS (SELECT 1 FROM circles_admin.sessions s WHERE s.operator_id = $1::uuid AND s.fingerprint = $3 AND s.app_id = $4::text AND s.revoked_at IS NULL AND s.expires_at > now())
     FOR UPDATE`,
    [actor.operatorId, actor.openId, actor.sessionFingerprint, currentAppId()]
  );
  const row = liveActor[0];
  if (!row)
    throw new AdminServiceError(
      401,
      "Administrative session is no longer authorized"
    );
  const liveRole = text(row.role) as AdminActor["role"];
  // A live admin may provision only an unbound lower-ranked operator after
  // source identity verification. Existing operator edits stay owner-only;
  // neither path can attach a Supabase subject (that is activation SQL).
  const canProvisionLinkedOperator =
    action.type === "operator.save" && !action.id && liveRole === "admin";
  if (!canAct(liveRole, action.type) && !canProvisionLinkedOperator)
    throw new AdminServiceError(403, "Your role cannot perform this action");
  return row;
}

function assertRecordedActionMatches(
  prior: Record<string, unknown>,
  action: AdminAction,
  digest: string
): void {
  if (prior.action !== action.type || prior.request_digest !== digest) {
    throw new AdminServiceError(
      409,
      "This request id was already used for a different action"
    );
  }
}

async function requireReportThresholdWriteAuthority(
  client: AdminQueryClient,
  actor: AdminIdentity,
  options: { stepUpVerified?: true; stepUpWindow?: true }
): Promise<void> {
  if (options.stepUpVerified !== true && options.stepUpWindow !== true)
    throw new AdminServiceError(401, STEP_UP_REQUIRED_MESSAGE);
  const threshold = await readReportReviewThresholdReadiness(client);
  if (
    !threshold.ready ||
    (await reportThresholdAuthorityCapabilityIssues(client)).length !== 0
  )
    throw new AdminServiceError(
      409,
      "Report threshold updates are unavailable under the approved contract"
    );
  const source = await inspectSourceParityStatus(client, actor);
  if (!source.ready || (await runtimeBoundaryIssues(client)).length !== 0)
    throw new AdminServiceError(
      409,
      "Report threshold updates require exact source readiness"
    );
  try {
    await client.query(
      `SELECT circles_admin.native_assert_report_threshold_authority($1::uuid,$2::text,$3::text,$4::text) LIMIT 1`,
      [actor.operatorId, actor.openId, actor.sessionFingerprint, ENV.appId]
    );
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("NATIVE_FORBIDDEN"))
      throw new AdminServiceError(
        403,
        "Current source-platform authority is required for report thresholds"
      );
    throw error;
  }
}

async function executeAdminActionOnce(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  action: AdminAction,
  requestId: string,
  enforcementReady: boolean,
  options: { stepUpVerified?: true; stepUpWindow?: true }
): Promise<AdminActionResult> {
  if (isRetiredLiveAdminActionType(action.type)) {
    throw new AdminServiceError(
      410,
      retiredLiveAdminActionMessage(action.type)
    );
  }
  const client = await pool.connect();
  try {
    // Settings desired states retain operator/advisory/singleton serialization,
    // but fresh admission metadata must not inherit a pre-lock stale snapshot.
    // Other local action isolation and bounded retry behavior are unchanged.
    await client.query(
      action.type === "settings.update"
        ? "BEGIN ISOLATION LEVEL READ COMMITTED"
        : "BEGIN ISOLATION LEVEL SERIALIZABLE"
    );
    const row = await requireCurrentActionActor(client, actor, action);
    const liveRole = text(row.role) as AdminActor["role"];
    const digest = actionFingerprint(action);
    const prior = await rows(
      client,
      `SELECT action, target_id, request_digest, request_metadata->'reportThresholdChanged' AS threshold_changed FROM circles_admin.audit WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid LIMIT 1`,
      [actor.operatorId, requestId]
    );
    let target = actionTarget(action);
    let reportThresholdChanged = false;
    let sensitiveEvent: SensitiveAdminActionEvent["kind"] | null = null;
    let sensitiveRole: string | undefined;
    let sensitivePreviousRole: string | undefined;
    if (prior[0]) {
      assertRecordedActionMatches(prior[0], action, digest);
      if (
        action.type === "settings.update" &&
        prior[0].threshold_changed === true
      )
        await requireReportThresholdWriteAuthority(client, actor, options);
      await client.query("COMMIT");
      return {
        action: text(prior[0].action) as AdminAction["type"],
        targetId: text(prior[0].target_id),
        idempotent: true,
        enforcement: "not-applicable",
      };
    }
    if (requiresMobileEnforcement(action) && !enforcementReady) {
      throw new AdminServiceError(
        409,
        "Live writes are disabled until mobile enforcement integration is activated"
      );
    }
    // Source tables remain SELECT-only. Serialize control-plane desired states
    // with advisory locks rather than source row locks requiring UPDATE grants.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [`circles-admin:${target.kind}:${target.id}`]
    );
    await requireTarget(client, action, actor);

    if (action.type === "settings.update") {
      const existingSettings = await rows(
        client,
        `SELECT value, value->>'maxUploadMb' AS max_upload_text, value->>'reportThreshold' AS report_threshold_text FROM circles_admin.settings WHERE singleton = true LIMIT 1 FOR UPDATE`
      );
      if (!validReportReviewThreshold(action.value.reportThreshold))
        throw new AdminServiceError(
          400,
          "Report threshold must be an integer from 1 to 100"
        );
      if (
        FEATURE_SETTING_KEYS.slice(0, 4).some(
          key => typeof action.value[key] !== "boolean"
        ) ||
        !Number.isInteger(action.value.maxUploadMb) ||
        action.value.maxUploadMb < 1 ||
        action.value.maxUploadMb > 20
      ) {
        throw new AdminServiceError(
          400,
          "Feature settings require four booleans and an integer upload limit from 1 to 20 MiB"
        );
      }
      const raw = existingSettings[0]?.value;
      const rawRecord =
        raw && typeof raw === "object" && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : null;
      // Display defaults and 3.0->3 repair are not authority to arm the reader.
      reportThresholdChanged =
        !rawRecord ||
        action.value.reportThreshold !== rawRecord.reportThreshold ||
        existingSettings[0]?.report_threshold_text !==
          String(action.value.reportThreshold);
      // Defaults are display-only. Repairing malformed values or raw 20.0 ->
      // 20 would arm the reader, so it is a gated change, not a branding save.
      const featureChanged =
        !rawRecord ||
        FEATURE_SETTING_KEYS.some(
          key => action.value[key] !== rawRecord[key]
        ) ||
        existingSettings[0]?.max_upload_text !==
          String(action.value.maxUploadMb);
      if (featureChanged) {
        const readiness = await readFeatureSettingsReadiness(
          client,
          getFeatureSettingsRequirements()
        );
        if (!readiness.ready) {
          throw new AdminServiceError(
            409,
            "Feature setting updates are unavailable until external integration is verified"
          );
        }
        // Trusted route evidence retains the existing token/window contract;
        // the client snapshot and the rollout receipt never replace step-up.
        if (options.stepUpVerified !== true && options.stepUpWindow !== true)
          throw new AdminServiceError(401, STEP_UP_REQUIRED_MESSAGE);
        await requireCurrentActionActor(client, actor, action);
        const source = await inspectSourceParityStatus(client, actor);
        const boundary = await runtimeBoundaryIssues(client);
        if (!source.ready || boundary.length !== 0) {
          throw new AdminServiceError(
            409,
            "Feature setting updates are unavailable until external integration is verified"
          );
        }
      }
      if (reportThresholdChanged)
        await requireReportThresholdWriteAuthority(client, actor, options);
      await client.query(
        `INSERT INTO circles_admin.settings (singleton, value, updated_by, updated_at) VALUES (true, $1::jsonb, $2::uuid, now()) ON CONFLICT (singleton) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [JSON.stringify(action.value), actor.operatorId]
      );
    } else if (action.type === "operator.save") {
      if (action.id === actor.operatorId) {
        throw new AdminServiceError(
          403,
          "Administrators cannot edit their own operator identity"
        );
      }
      if (action.value.role === "owner")
        throw new AdminServiceError(
          403,
          "Owner role can only be provisioned by activation SQL"
        );
      if (!action.id) {
        if (
          liveRole !== "owner" &&
          operatorRoleRank(action.value.role) >= operatorRoleRank(liveRole)
        ) {
          throw new AdminServiceError(
            403,
            "Administrators cannot provision an equal or higher operator role"
          );
        }
        const sourceUser = await rows(
          client,
          `SELECT id FROM circles_app.users WHERE id = circles_admin.source_user_id_for_open_id($1::text) LIMIT 1`,
          [action.value.openId]
        );
        if (!sourceUser[0]) {
          throw new AdminServiceError(
            409,
            "Operator identity must match an existing source user"
          );
        }
        const linkedOperator = await rows(
          client,
          `SELECT id FROM circles_admin.operators WHERE open_id = $1::text LIMIT 1`,
          [action.value.openId]
        );
        if (linkedOperator[0]) {
          throw new AdminServiceError(
            409,
            "Source identity already has an operator"
          );
        }
        const operatorId = randomUUID();
        await client.query(
          `INSERT INTO circles_admin.operators (id, name, email, open_id, role) VALUES ($1::uuid, $2, $3, $4, $5)`,
          [
            operatorId,
            action.value.name,
            action.value.email,
            action.value.openId,
            action.value.role,
          ]
        );
        target = { kind: "operator", id: operatorId };
        sensitiveEvent = "operator.create";
        sensitiveRole = action.value.role;
      } else {
        const targetOperator = await rows(
          client,
          `SELECT role, open_id FROM circles_admin.operators WHERE id = $1::uuid FOR UPDATE`,
          [action.id]
        );
        if (!targetOperator[0])
          throw new AdminServiceError(404, "Operator not found");
        if (targetOperator[0].role === "owner")
          throw new AdminServiceError(403, "Owner operator cannot be changed");
        if (text(targetOperator[0].open_id) !== action.value.openId) {
          throw new AdminServiceError(
            409,
            "An existing operator identity cannot be changed"
          );
        }
        if (
          operatorRoleRank(action.value.role) >
          operatorRoleRank(text(targetOperator[0].role) as AdminActor["role"])
        ) {
          throw new AdminServiceError(
            403,
            "Operator promotion requires activation SQL"
          );
        }
        if (action.value.role !== text(targetOperator[0].role)) {
          sensitiveEvent = "operator.role-change";
          sensitiveRole = action.value.role;
          sensitivePreviousRole = text(targetOperator[0].role) ?? undefined;
        }
        const sourceUser = await rows(
          client,
          `SELECT id FROM circles_app.users WHERE id = circles_admin.source_user_id_for_open_id($1::text) LIMIT 1`,
          [action.value.openId]
        );
        if (!sourceUser[0]) {
          throw new AdminServiceError(
            409,
            "Operator identity must match an existing source user"
          );
        }
        await client.query(
          `UPDATE circles_admin.operators SET name = $2, email = $3, role = $4 WHERE id = $1::uuid`,
          [action.id, action.value.name, action.value.email, action.value.role]
        );
      }
    } else if (action.type === "operator.revoke") {
      if (action.id === actor.operatorId)
        throw new AdminServiceError(
          403,
          "Administrators cannot revoke themselves"
        );
      const targetOperator = await rows(
        client,
        `SELECT role FROM circles_admin.operators WHERE id = $1::uuid FOR UPDATE`,
        [action.id]
      );
      if (!targetOperator[0])
        throw new AdminServiceError(404, "Operator not found");
      if (targetOperator[0].role === "owner")
        throw new AdminServiceError(403, "Owner operator cannot be revoked");
      await client.query(
        `UPDATE circles_admin.operators SET status = 'revoked' WHERE id = $1::uuid`,
        [action.id]
      );
      sensitiveEvent = "operator.revoke";
      await client.query(
        `UPDATE circles_admin.sessions SET revoked_at = now() WHERE operator_id = $1::uuid AND revoked_at IS NULL`,
        [action.id]
      );
    } else {
      throw new AdminServiceError(400, "Unsupported administrative action");
    }
    await client.query(
      `INSERT INTO circles_admin.audit (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note, request_digest, request_metadata) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, $8, $9, $10, $11::jsonb)`,
      [
        randomUUID(),
        actor.operatorId,
        text(row.name),
        liveRole,
        requestId,
        action.type,
        target.kind,
        target.id,
        action.note,
        digest,
        JSON.stringify(
          reportThresholdChanged ? { reportThresholdChanged: true } : {}
        ),
      ]
    );
    await client.query("COMMIT");
    if (sensitiveEvent) {
      notifySensitiveAdminAction({
        kind: sensitiveEvent,
        actorOperatorId: actor.operatorId,
        actorName: actor.name,
        targetOperatorId: target.id,
        requestId,
        ...(sensitiveRole !== undefined ? { role: sensitiveRole } : {}),
        ...(sensitivePreviousRole !== undefined
          ? { previousRole: sensitivePreviousRole }
          : {}),
      });
    }
    maybeEmitSensitiveActionAlert(action, {
      targetKind: target.kind,
      targetId: target.id,
      actorOperatorId: actor.operatorId,
      actorRole: liveRole,
      requestId,
      ...(options.stepUpVerified ? { stepUpVerified: true as const } : {}),
      ...(options.stepUpWindow ? { stepUpWindow: true as const } : {}),
    });
    const needsMobile = requiresMobileEnforcement(action);
    return {
      action: action.type,
      targetId: target.id,
      idempotent: false,
      enforcement: !needsMobile
        ? "not-applicable"
        : enforcementReady
          ? "awaiting-mobile-adapter"
          : "disabled",
    };
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* transaction is already closed */
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Serialization failures are expected under concurrent admin writes; retry a bounded number of times. */
const ADMIN_ACTION_SERIALIZATION_RETRIES = 3;
const AUDIT_REQUEST_ID_CONSTRAINT = "audit_actor_operator_id_request_id_key";

/**
 * Re-reads the audit row for an already-used request id. A duplicate-key error
 * on (actor_operator_id, request_id) means a concurrent delivery of the same
 * request committed first, so the correct answer is the recorded result rather
 * than a 409 that reads to the operator as "your action conflicted".
 */
async function replayRecordedAction(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  action: AdminAction,
  requestId: string,
  options: { stepUpVerified?: true; stepUpWindow?: true }
): Promise<AdminActionResult | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
    // Recovery is a new transaction, not authority inherited from the loser.
    await requireCurrentActionActor(client, actor, action);
    const prior = await rows(
      client,
      `SELECT action, target_id, request_digest, request_metadata->'reportThresholdChanged' AS threshold_changed FROM circles_admin.audit
        WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid
        LIMIT 1`,
      [actor.operatorId, requestId]
    );
    const row = prior[0];
    if (!row) {
      await client.query("COMMIT");
      return null;
    }
    assertRecordedActionMatches(row, action, actionFingerprint(action));
    if (action.type === "settings.update" && row.threshold_changed === true)
      await requireReportThresholdWriteAuthority(client, actor, options);
    await client.query("COMMIT");
    return {
      action: text(row.action) as AdminAction["type"],
      targetId: text(row.target_id),
      idempotent: true,
      enforcement: "not-applicable",
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function executeAdminAction(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  action: AdminAction,
  requestId: string,
  enforcementReady = isAdminEnforcementReady(),
  options: { stepUpVerified?: true; stepUpWindow?: true } = {}
): Promise<AdminActionResult> {
  for (
    let attempt = 1;
    attempt <= ADMIN_ACTION_SERIALIZATION_RETRIES;
    attempt += 1
  ) {
    try {
      return await executeAdminActionOnce(
        pool,
        actor,
        action,
        requestId,
        enforcementReady,
        options
      );
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (code === "40001" && attempt < ADMIN_ACTION_SERIALIZATION_RETRIES) {
        continue;
      }
      if (
        code === "23505" &&
        (error as { constraint?: unknown }).constraint ===
          AUDIT_REQUEST_ID_CONSTRAINT
      ) {
        try {
          const replay = await replayRecordedAction(
            pool,
            actor,
            action,
            requestId,
            options
          );
          if (replay) return replay;
        } catch (recoveryError) {
          if ((recoveryError as { code?: unknown } | null)?.code !== "40001") {
            throw recoveryError;
          }
          if (attempt < ADMIN_ACTION_SERIALIZATION_RETRIES) continue;
        }
      }
      if (code === "40001" || code === "23505")
        throw new AdminServiceError(
          409,
          "Action conflicts with current source state"
        );
      throw error;
    }
  }
  throw new AdminServiceError(
    409,
    "Action conflicts with current source state"
  );
}
