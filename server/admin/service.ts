import { randomUUID } from "node:crypto";
import type {
  AdminAction,
  AdminActor,
  AdminCircle,
  AdminMember,
  AdminOperator,
  AdminPost,
  AdminReport,
  AdminSnapshot,
  AdminStream,
  AdminUser,
  AnalyticsPoint,
  AuditEntry,
  PlatformSettings,
} from "@shared/admin";
import { canAct } from "@shared/admin";
import { isAdminEnforcementReady } from "./config";
import type {
  AdminActionResult,
  AdminIdentity,
  AdminQueryClient,
  AdminTransactionalPool,
} from "./types";
import { actionTarget, requiresMobileEnforcement } from "./validation";

const SNAPSHOT_LIMIT = 100;
const MEMBER_LIMIT = 20;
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
function number(value: unknown): number {
  return typeof value === "number" ? value : Number(value ?? 0) || 0;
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
function roleCanReadSensitive(role: AdminActor["role"]): boolean {
  return role === "owner" || role === "admin";
}
function roleCanViewPrivateMetadata(role: AdminActor["role"]): boolean {
  return role !== "analyst";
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

export async function loadAdminSnapshot(
  client: AdminQueryClient,
  actor: AdminActor & { isPlatformAdmin?: boolean }
): Promise<AdminSnapshot> {
  const sensitive = roleCanReadSensitive(actor.role);
  const privateMetadata = roleCanViewPrivateMetadata(actor.role);
  const privateText = sensitive && actor.isPlatformAdmin === true;
  const userRows = await rows(
    client,
    `
    SELECT u.id::text, COALESCE(p.name, u.name, '') AS name, COALESCE(p.handle, '') AS handle,
      ${sensitive ? "COALESCE(u.email, '')" : "''::text"} AS email, COALESCE(p.avatar, '') AS avatar,
      u.role::text AS platform_role, u."createdAt" AS created_at, u."lastSignedIn" AS last_active_at,
      COALESCE(post_counts.posts, 0)::int AS posts, COALESCE(circle_counts.circles, 0)::int AS circles,
      COALESCE(p.bio, '') AS bio, es.state->>'status' AS status_state, es.state->>'verified' AS verified_state
    FROM circles_app.users u
    LEFT JOIN circles_app.profiles p ON p."userId" = u.id
    LEFT JOIN LATERAL (SELECT count(*)::int AS posts FROM circles_app.posts po WHERE po."authorId" = u.id) post_counts ON true
    LEFT JOIN LATERAL (SELECT count(*)::int AS circles FROM circles_app.memberships m WHERE m."userId" = u.id) circle_counts ON true
    LEFT JOIN circles_admin.entity_state es ON es.entity_kind = 'user' AND es.entity_id = u.id::text
    ORDER BY u.id DESC LIMIT $1`,
    [SNAPSHOT_LIMIT]
  );
  const users: AdminUser[] = userRows.map(row => ({
    id: text(row.id),
    name: text(row.name),
    handle: text(row.handle),
    email: text(row.email),
    avatar: text(row.avatar),
    status: row.status_state === "suspended" ? "suspended" : "active",
    verified: row.verified_state === "true",
    joinedAt: date(row.created_at),
    lastActiveAt: date(row.last_active_at),
    posts: number(row.posts),
    circles: number(row.circles),
    role: row.platform_role === "admin" ? "admin" : "user",
    bio: text(row.bio),
  }));

  const circleRows = await rows(
    client,
    `
    SELECT c.id::text, c.name, c.description, c.category, c.privacy::text, c.image, c.color,
      COALESCE(owner_profile.name, owner_user.name, '') AS owner,
      c."createdAt" AS created_at, COALESCE(member_counts.members, 0)::int AS members,
      COALESCE(post_counts.posts, 0)::int AS posts, es.state->>'status' AS status_state
    FROM circles_app.circles c
    JOIN circles_app.users owner_user ON owner_user.id = c."ownerId"
    LEFT JOIN circles_app.profiles owner_profile ON owner_profile."userId" = owner_user.id
    LEFT JOIN LATERAL (SELECT count(*)::int AS members FROM circles_app.memberships m WHERE m."circleId" = c.id) member_counts ON true
    LEFT JOIN LATERAL (SELECT count(*)::int AS posts FROM circles_app.posts po WHERE po."circleId" = c.id) post_counts ON true
    LEFT JOIN circles_admin.entity_state es ON es.entity_kind = 'circle' AND es.entity_id = c.id::text
    WHERE $1::boolean OR c.privacy = 'public'
    ORDER BY c.id DESC LIMIT $2`,
    [privateMetadata, SNAPSHOT_LIMIT]
  );
  const circleIds = circleRows.map(row => number(row.id)).filter(id => id > 0);
  const membersByCircle = new Map<string, AdminMember[]>();
  if (privateMetadata && circleIds.length) {
    const memberRows = await rows(
      client,
      `
      SELECT "circleId"::text AS circle_id, id::text, name, avatar, role::text FROM (
        SELECT m."circleId", u.id, COALESCE(p.name, u.name, '') AS name, COALESCE(p.avatar, '') AS avatar, m.role,
          row_number() OVER (PARTITION BY m."circleId" ORDER BY m.id) AS ordinal
        FROM circles_app.memberships m
        JOIN circles_app.users u ON u.id = m."userId"
        LEFT JOIN circles_app.profiles p ON p."userId" = u.id
        WHERE m."circleId" = ANY($1::int[])
      ) bounded WHERE ordinal <= $2
      ORDER BY circle_id, ordinal`,
      [circleIds, MEMBER_LIMIT]
    );
    for (const row of memberRows) {
      const key = text(row.circle_id);
      const current = membersByCircle.get(key) ?? [];
      current.push({
        id: text(row.id),
        name: text(row.name),
        avatar: text(row.avatar),
        role: ["owner", "moderator", "member", "pending"].includes(
          text(row.role)
        )
          ? (text(row.role) as AdminMember["role"])
          : "member",
      });
      membersByCircle.set(key, current);
    }
  }
  const circles: AdminCircle[] = circleRows.map(row => ({
    id: text(row.id),
    name: text(row.name),
    description: text(row.description),
    category: text(row.category),
    privacy: row.privacy === "private" ? "private" : "public",
    status: row.status_state === "paused" ? "paused" : "active",
    owner: text(row.owner),
    image: row.privacy === "private" ? "" : text(row.image),
    color: text(row.color),
    members: number(row.members),
    posts: number(row.posts),
    createdAt: date(row.created_at),
    membership: membersByCircle.get(text(row.id)) ?? [],
  }));

  const postRows = await rows(
    client,
    `
    SELECT p.id::text, p."authorId"::text AS author_id, COALESCE(profile.name, author_user.name, '') AS author,
      COALESCE(profile.avatar, '') AS avatar,
      CASE WHEN c.privacy = 'private' AND NOT $1::boolean THEN '' ELSE p.text END AS text,
      CASE WHEN c.privacy = 'private' THEN '' ELSE COALESCE(p.media, '') END AS image,
      p."mediaType"::text AS kind, COALESCE(c.name, '') AS circle, p."circleId"::text AS circle_id,
      p."createdAt" AS created_at, COALESCE(like_counts.likes, 0)::int AS likes,
      COALESCE(comment_counts.comments, 0)::int AS comments, es.state->>'status' AS status_state
    FROM circles_app.posts p
    JOIN circles_app.users author_user ON author_user.id = p."authorId"
    LEFT JOIN circles_app.profiles profile ON profile."userId" = author_user.id
    LEFT JOIN circles_app.circles c ON c.id = p."circleId"
    LEFT JOIN LATERAL (SELECT count(*)::int AS likes FROM circles_app.reactions r WHERE r."postId" = p.id) like_counts ON true
    LEFT JOIN LATERAL (SELECT count(*)::int AS comments FROM circles_app.comments cm WHERE cm."postId" = p.id) comment_counts ON true
    LEFT JOIN circles_admin.entity_state es ON es.entity_kind = 'post' AND es.entity_id = p.id::text
    WHERE $2::boolean OR c.privacy IS DISTINCT FROM 'private'
    ORDER BY p.id DESC LIMIT $3`,
    [privateText, privateMetadata, SNAPSHOT_LIMIT]
  );
  const posts: AdminPost[] = postRows.map(row => ({
    id: text(row.id),
    authorId: text(row.author_id),
    author: text(row.author),
    avatar: text(row.avatar),
    text: text(row.text),
    image: text(row.image),
    kind: ["text", "photo", "video"].includes(text(row.kind))
      ? (text(row.kind) as AdminPost["kind"])
      : "text",
    circle: text(row.circle),
    circleId: text(row.circle_id) || null,
    status: row.status_state === "removed" ? "removed" : "published",
    likes: number(row.likes),
    comments: number(row.comments),
    createdAt: date(row.created_at),
  }));

  const reportRows =
    actor.role === "analyst"
      ? []
      : await rows(
          client,
          `
    SELECT r.id::text, r."postId"::text AS post_id, p."authorId"::text AS subject_user_id,
      COALESCE(profile.name, source_user.name, '') AS subject, r.reason, r."createdAt" AS created_at,
      count(*) OVER (PARTITION BY r."postId")::int AS report_count,
      latest.status AS review_status, COALESCE(reviewer.name, '') AS reviewer, COALESCE(latest.note, '') AS note
    FROM circles_app.reports r
    JOIN circles_app.posts p ON p.id = r."postId"
    JOIN circles_app.users source_user ON source_user.id = p."authorId"
    LEFT JOIN circles_app.profiles profile ON profile."userId" = source_user.id
    LEFT JOIN LATERAL (
      SELECT rr.status, rr.note, rr.reviewer_operator_id FROM circles_admin.report_reviews rr
      WHERE rr.report_id = r.id::text ORDER BY rr.created_at DESC, rr.id DESC LIMIT 1
    ) latest ON true
    LEFT JOIN circles_admin.operators reviewer ON reviewer.id = latest.reviewer_operator_id
    ORDER BY r.id DESC LIMIT $1`,
          [SNAPSHOT_LIMIT]
        );
  const reports: AdminReport[] = reportRows.map(row => ({
    id: text(row.id),
    postId: text(row.post_id),
    subjectUserId: text(row.subject_user_id),
    subject: text(row.subject),
    reason: text(row.reason),
    details: "",
    priority:
      number(row.report_count) >= 5
        ? "high"
        : number(row.report_count) >= 2
          ? "medium"
          : "low",
    status: ["reviewing", "resolved", "dismissed"].includes(
      text(row.review_status)
    )
      ? (text(row.review_status) as AdminReport["status"])
      : "open",
    count: number(row.report_count),
    createdAt: date(row.created_at),
    reviewer: text(row.reviewer),
    note: text(row.note),
  }));

  const streamRows = await rows(
    client,
    `
    SELECT s.id::text, s.title, COALESCE(profile.name, host.name, '') AS host, COALESCE(c.name, '') AS circle,
      CASE WHEN c.privacy = 'private' THEN '' ELSE s.thumbnail END AS image,
      CASE WHEN es.state->>'status' = 'ended' THEN 'ended' ELSE s.status::text END AS status,
      s."createdAt" AS started_at, COALESCE(viewer_counts.viewers, 0)::int AS viewers
    FROM circles_app.streams s
    LEFT JOIN circles_app.users host ON host.id = s."hostId"
    LEFT JOIN circles_app.profiles profile ON profile."userId" = host.id
    LEFT JOIN circles_app.circles c ON c.id = s."circleId"
    LEFT JOIN LATERAL (SELECT count(*)::int AS viewers FROM circles_app."liveViewers" lv WHERE lv."streamId" = s.id AND lv."leftAt" IS NULL) viewer_counts ON true
    LEFT JOIN circles_admin.entity_state es ON es.entity_kind = 'stream' AND es.entity_id = s.id::text
    WHERE $1::boolean OR c.privacy IS DISTINCT FROM 'private'
    ORDER BY s.id DESC LIMIT $2`,
    [privateMetadata, SNAPSHOT_LIMIT]
  );
  const streams: AdminStream[] = streamRows.map(row => ({
    id: text(row.id),
    title: text(row.title),
    host: text(row.host),
    circle: text(row.circle),
    image: text(row.image),
    status: row.status === "live" ? "live" : "ended",
    viewers: number(row.viewers),
    startedAt: date(row.started_at),
  }));

  const teamRows = await rows(
    client,
    `SELECT id::text, name, ${sensitive ? "email" : "''::text"} AS email, open_id, role, status, last_active_at FROM circles_admin.operators ORDER BY created_at ASC LIMIT $1`,
    [SNAPSHOT_LIMIT]
  );
  const team: AdminOperator[] = teamRows.map(row => ({
    id: text(row.id),
    name: text(row.name),
    email: text(row.email),
    openId: text(row.open_id),
    role: text(row.role) as AdminOperator["role"],
    status: row.status === "active" ? "active" : "revoked",
    lastActiveAt: date(row.last_active_at),
  }));
  const auditRows = await rows(
    client,
    `SELECT id::text, actor_name, actor_role, action, target_kind, target_id, ${actor.role === "analyst" ? "''::text" : "note"} AS note, created_at FROM circles_admin.audit ORDER BY created_at DESC LIMIT $1`,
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
  const analyticsRows = await rows(
    client,
    `
    SELECT d.day::date::text AS date,
      (SELECT count(*)::int FROM circles_app.users u WHERE u."createdAt" >= d.day AND u."createdAt" < d.day + interval '1 day') AS users,
      (SELECT count(*)::int FROM circles_app.posts p WHERE p."createdAt" >= d.day AND p."createdAt" < d.day + interval '1 day') AS posts,
      (SELECT count(*)::int FROM circles_app.circles c WHERE c."createdAt" >= d.day AND c."createdAt" < d.day + interval '1 day') AS circles,
      (SELECT count(*)::int FROM circles_app.reactions r WHERE r."createdAt" >= d.day AND r."createdAt" < d.day + interval '1 day') AS engagement,
      (SELECT count(*)::int FROM circles_app.reports r WHERE r."createdAt" >= d.day AND r."createdAt" < d.day + interval '1 day') AS reports
    FROM generate_series(current_date - interval '89 days', current_date, interval '1 day') AS d(day)
    ORDER BY d.day`
  );
  const analytics: AnalyticsPoint[] = analyticsRows.map(row => ({
    date: text(row.date),
    users: number(row.users),
    posts: number(row.posts),
    circles: number(row.circles),
    engagement: number(row.engagement),
    reports: number(row.reports),
  }));
  const totalRows = await rows(
    client,
    `SELECT
    (SELECT count(*)::int FROM circles_app.users) AS users,
    (SELECT count(*)::int FROM circles_app.circles) AS circles,
    (SELECT count(*)::int FROM circles_app.posts) AS posts,
    (SELECT count(*)::int FROM circles_app.users WHERE "lastSignedIn" >= now() - interval '30 days') AS active_users`
  );
  const totals = totalRows[0] ?? {};
  return {
    actor,
    users,
    circles,
    posts,
    reports,
    streams,
    team,
    audit,
    settings: settingsFrom(settingsRows[0]?.value, !sensitive),
    analytics,
    totals: {
      users: number(totals.users),
      circles: number(totals.circles),
      posts: number(totals.posts),
      activeUsers: number(totals.active_users),
    },
    connection: {
      mode: "live",
      ready: true,
      writesReady: isAdminEnforcementReady(),
      message: isAdminEnforcementReady()
        ? "Admin control plane connected. Status changes are desired states until the mobile adapter confirms enforcement."
        : "Read-only live workspace. Complete the mobile adapter integration and explicit activation before enabling writes.",
    },
  };
}

async function requireTarget(
  client: AdminQueryClient,
  action: AdminAction,
  actor: AdminIdentity
): Promise<void> {
  switch (action.type) {
    case "user.status":
    case "user.verify": {
      const result = await rows(
        client,
        `SELECT u.id::text, u."openId" AS open_id, u.role::text AS platform_role, EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.open_id = u."openId" AND o.status = 'active') AS is_operator FROM circles_app.users u WHERE u.id = $1::int`,
        [action.id]
      );
      if (!result[0]) throw new AdminServiceError(404, "User not found");
      if (result[0].open_id === actor.openId)
        throw new AdminServiceError(
          403,
          "Administrators cannot change their own account state"
        );
      if (
        action.type === "user.status" &&
        (result[0].platform_role === "admin" || result[0].is_operator === true)
      ) {
        throw new AdminServiceError(
          403,
          "Administrator accounts are protected from account suspension"
        );
      }
      return;
    }
    case "circle.status": {
      const result = await rows(
        client,
        `SELECT id FROM circles_app.circles WHERE id = $1::int`,
        [action.id]
      );
      if (!result[0]) throw new AdminServiceError(404, "Circle not found");
      return;
    }
    case "post.status": {
      const result = await rows(
        client,
        `SELECT p.id, u."openId" AS open_id FROM circles_app.posts p JOIN circles_app.users u ON u.id = p."authorId" WHERE p.id = $1::int`,
        [action.id]
      );
      if (!result[0]) throw new AdminServiceError(404, "Post not found");
      if (result[0].open_id === actor.openId)
        throw new AdminServiceError(
          403,
          "Administrators cannot review their own post"
        );
      return;
    }
    case "stream.end": {
      const result = await rows(
        client,
        `SELECT id FROM circles_app.streams WHERE id = $1::int`,
        [action.id]
      );
      if (!result[0]) throw new AdminServiceError(404, "Stream not found");
      return;
    }
    case "report.resolve": {
      const result = await rows(
        client,
        `SELECT r.id, subject."openId" AS subject_open_id, reporter."openId" AS reporter_open_id FROM circles_app.reports r JOIN circles_app.posts p ON p.id = r."postId" JOIN circles_app.users subject ON subject.id = p."authorId" JOIN circles_app.users reporter ON reporter.id = r."reporterId" WHERE r.id = $1::int`,
        [action.id]
      );
      if (!result[0]) throw new AdminServiceError(404, "Report not found");
      if (
        result[0].subject_open_id === actor.openId ||
        result[0].reporter_open_id === actor.openId
      )
        throw new AdminServiceError(
          403,
          "Administrators cannot review their own report or post"
        );
      const previous = await rows(
        client,
        `SELECT status FROM circles_admin.report_reviews WHERE report_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
        [action.id]
      );
      if (
        previous[0] &&
        ["resolved", "dismissed"].includes(text(previous[0].status))
      )
        throw new AdminServiceError(409, "Report already has a final review");
      return;
    }
    case "settings.update":
    case "operator.save":
    case "operator.revoke":
      return;
  }
}

function entityState(
  action: AdminAction
): { kind: string; id: string; key: string; value: string | boolean } | null {
  switch (action.type) {
    case "user.status":
      return {
        kind: "user",
        id: action.id,
        key: "status",
        value: action.value,
      };
    case "user.verify":
      return {
        kind: "user",
        id: action.id,
        key: "verified",
        value: action.value,
      };
    case "circle.status":
      return {
        kind: "circle",
        id: action.id,
        key: "status",
        value: action.value,
      };
    case "post.status":
      return {
        kind: "post",
        id: action.id,
        key: "status",
        value: action.value,
      };
    case "stream.end":
      return { kind: "stream", id: action.id, key: "status", value: "ended" };
    default:
      return null;
  }
}

export async function executeAdminAction(
  pool: AdminTransactionalPool,
  actor: AdminIdentity,
  action: AdminAction,
  requestId: string,
  enforcementReady = isAdminEnforcementReady()
): Promise<AdminActionResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
    const liveActor = await rows(
      client,
      `SELECT id::text, name, email, open_id, role, status, last_active_at FROM circles_admin.operators WHERE id = $1::uuid AND open_id = $2 AND status = 'active' FOR UPDATE`,
      [actor.operatorId, actor.openId]
    );
    const row = liveActor[0];
    if (!row)
      throw new AdminServiceError(
        401,
        "Administrative session is no longer authorized"
      );
    const liveRole = text(row.role) as AdminActor["role"];
    if (!canAct(liveRole, action.type))
      throw new AdminServiceError(403, "Your role cannot perform this action");
    const prior = await rows(
      client,
      `SELECT action, target_id FROM circles_admin.audit WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid LIMIT 1`,
      [actor.operatorId, requestId]
    );
    let target = actionTarget(action);
    if (prior[0]) {
      await client.query("COMMIT");
      return {
        action: text(prior[0].action) as AdminAction["type"],
        targetId: text(prior[0].target_id),
        idempotent: true,
        enforcement: "not-applicable",
      };
    }
    if (!enforcementReady) {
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
      await client.query(
        `INSERT INTO circles_admin.settings (singleton, value, updated_by, updated_at) VALUES (true, $1::jsonb, $2::uuid, now()) ON CONFLICT (singleton) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [JSON.stringify(action.value), actor.operatorId]
      );
    } else if (action.type === "operator.save") {
      if (action.value.role === "owner")
        throw new AdminServiceError(
          403,
          "Owner role can only be provisioned by activation SQL"
        );
      if (action.id) {
        const targetOperator = await rows(
          client,
          `SELECT role FROM circles_admin.operators WHERE id = $1::uuid FOR UPDATE`,
          [action.id]
        );
        if (!targetOperator[0])
          throw new AdminServiceError(404, "Operator not found");
        if (targetOperator[0].role === "owner")
          throw new AdminServiceError(403, "Owner operator cannot be changed");
        await client.query(
          `UPDATE circles_admin.operators SET name = $2, email = $3, open_id = $4, role = $5 WHERE id = $1::uuid`,
          [
            action.id,
            action.value.name,
            action.value.email,
            action.value.openId,
            action.value.role,
          ]
        );
      } else {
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
      await client.query(
        `UPDATE circles_admin.sessions SET revoked_at = now() WHERE operator_id = $1::uuid AND revoked_at IS NULL`,
        [action.id]
      );
    } else if (action.type === "report.resolve") {
      await client.query(
        `INSERT INTO circles_admin.report_reviews (id, report_id, reviewer_operator_id, status, note) VALUES ($1::uuid, $2, $3::uuid, $4, $5)`,
        [randomUUID(), action.id, actor.operatorId, action.value, action.note]
      );
    } else {
      const state = entityState(action);
      if (!state)
        throw new AdminServiceError(400, "Unsupported administrative action");
      await client.query(
        `INSERT INTO circles_admin.entity_state (entity_kind, entity_id, state, enforcement_requested, enforced_at, updated_by, updated_at) VALUES ($1, $2, jsonb_build_object($3::text, $4::jsonb), $5, NULL, $6::uuid, now()) ON CONFLICT (entity_kind, entity_id) DO UPDATE SET state = circles_admin.entity_state.state || EXCLUDED.state, enforcement_requested = EXCLUDED.enforcement_requested, enforced_at = NULL, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
        [
          state.kind,
          state.id,
          state.key,
          JSON.stringify(state.value),
          enforcementReady,
          actor.operatorId,
        ]
      );
    }
    await client.query(
      `INSERT INTO circles_admin.audit (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note) VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6, $7, $8, $9)`,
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
      ]
    );
    await client.query("COMMIT");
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

export async function adminReadiness(
  client: AdminQueryClient
): Promise<{ ready: boolean; tables: string[] }> {
  const result = await rows(
    client,
    `SELECT required.table_name, to_regclass(required.table_name) IS NOT NULL AS present
    FROM (VALUES
      ('circles_admin.operators'), ('circles_admin.sessions'), ('circles_admin.audit'),
      ('circles_app.users'), ('circles_app.profiles'), ('circles_app.circles'),
      ('circles_app.posts'), ('circles_app.reports'), ('circles_app.streams')
    ) AS required(table_name)`
  );
  const tables = result
    .filter(row => row.present === true || row.present === "t")
    .map(row => text(row.table_name));
  return { ready: tables.length === 9, tables };
}
