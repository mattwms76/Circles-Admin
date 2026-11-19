import {
  knownSpaceSql,
  postSpaceSql,
  sameSpaceMembershipCountSql,
  sameSpacePostCountSql,
  sameSpaceSql,
  streamSpaceSql,
} from "./age-space-sql";

/**
 * Every SQL statement the live source reader and native executor use, in one
 * place. Statements are constants: no caller-supplied text is ever spliced in,
 * all values are bound parameters. The Teen/Adult rules come only from
 * ./age-space-sql.
 */

export const VIEWER_LEASE_SECONDS = 30;
export const HOST_LEASE_SECONDS = 45;

/** The sealed named operations the admin runtime may execute. */
export const NATIVE_FUNCTIONS = [
  "native_profile_correct",
  "native_circle_home",
  "native_circle_pin",
  "native_membership_approve",
  "native_membership_role",
  "native_membership_remove",
  "native_moderation_resolve",
  "native_stream_force_end",
] as const;

// --- shared visibility pieces --------------------------------------------------

/** A post's established space (its circle's, when author and circle agree). */
const VISIBLE_POST = knownSpaceSql(postSpaceSql("po", "pc", "pa"));
/** A post listed directly from the posts table (aliases p / c / ap). */
const VISIBLE_OWN_POST = knownSpaceSql(postSpaceSql("p", "c", "ap"));
/** A stream's established space (aliases s / c / hp). */
const VISIBLE_STREAM = knownSpaceSql(streamSpaceSql("s", "c", "hp"));

/** Joins a child table's postId to its post, circle and author profile. */
function postVisibilityJoins(child: string): string {
  return `JOIN circles_app.posts po ON po.id = ${child}."postId"
    LEFT JOIN circles_app.circles pc ON pc.id = po."circleId"
    LEFT JOIN circles_app.profiles pa ON pa."userId" = po."authorId"`;
}

/** Joins a child table's streamId to its stream, circle and host profile. */
function streamVisibilityJoins(child: string): string {
  return `JOIN circles_app.streams s ON s.id = ${child}."streamId"
    LEFT JOIN circles_app.circles c ON c.id = s."circleId"
    LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"`;
}

// --- list pages -------------------------------------------------------------------

/**
 * One definition per paged table. The row query and the total query are BOTH
 * generated from `from` + `where`, so they can never drift apart. `where` uses
 * parameters $1..$n (the caller's values); LIMIT/OFFSET follow as $n+1, $n+2.
 */
export type ListSpec = {
  select: string;
  from: string;
  where: string;
  orderBy: string;
};

export const LIST_SPECS = {
  users: {
    select: `SELECT u.id, COALESCE(u.name, '') AS name, u.role::text AS role,
    u."createdAt" AS "createdAt", u."lastSignedIn" AS "lastSignedIn",
    COALESCE(p.name, '') AS "profileName", COALESCE(p.handle, '') AS handle,
    COALESCE(p.avatar, '') AS avatar, p."ageSpace" AS "ageSpace",
    ${sameSpacePostCountSql("u", "p")} AS "postCount",
    ${sameSpaceMembershipCountSql("u", "p")} AS "circleCount"`,
    from: `FROM circles_app.users u
    LEFT JOIN circles_app.profiles p ON p."userId" = u.id`,
    where: `${knownSpaceSql('p."ageSpace"')}
    AND ($1::text = '' OR COALESCE(p.name, u.name, '') ILIKE $2 ESCAPE '\\' OR COALESCE(p.handle, '') ILIKE $2 ESCAPE '\\')`,
    orderBy: `u.id ASC`,
  },
  profiles: {
    select: `SELECT p."userId" AS "userId", p.name, p.handle, p.bio, p.avatar, p.cover,
    p."ageSpace" AS "ageSpace",
    p."createdAt" AS "createdAt", p."updatedAt" AS "updatedAt"`,
    from: `FROM circles_app.profiles p`,
    where: `${knownSpaceSql('p."ageSpace"')}
    AND ($1::text = '' OR p.name ILIKE $2 ESCAPE '\\' OR p.handle ILIKE $2 ESCAPE '\\')`,
    orderBy: `p."userId" ASC`,
  },
  circles: {
    select: `SELECT c.id, c.name, c.description, c.category, c.privacy::text AS privacy, c.image, c.color,
    c."ageSpace" AS "ageSpace",
    c."createdAt" AS "createdAt", c."updatedAt" AS "updatedAt",
    (SELECT count(*)::int FROM circles_app.memberships m
    JOIN circles_app.profiles mp ON mp."userId" = m."userId" AND ${sameSpaceSql('mp."ageSpace"', 'c."ageSpace"')}
    WHERE m."circleId" = c.id AND m.role <> 'pending') AS "memberCount",
    (SELECT count(*)::int FROM circles_app.posts p
    JOIN circles_app.profiles pp ON pp."userId" = p."authorId" AND ${sameSpaceSql('pp."ageSpace"', 'c."ageSpace"')}
    WHERE p."circleId" = c.id) AS "postCount"`,
    from: `FROM circles_app.circles c`,
    where: `${knownSpaceSql('c."ageSpace"')}
    AND ($1::int IS NULL OR c.id = $1)
    AND ($2::boolean OR c.privacy = 'public')
    AND ($3::text = '' OR c.name ILIKE $4 ESCAPE '\\' OR c.description ILIKE $4 ESCAPE '\\')`,
    orderBy: `c."createdAt" DESC, c.id DESC`,
  },
  posts: {
    select: `SELECT p.id, p."authorId" AS "authorId", p."circleId" AS "circleId", p.text,
    p."mediaType"::text AS "mediaType", p."createdAt" AS "createdAt", p."updatedAt" AS "updatedAt",
    (SELECT count(*)::int FROM circles_app.reactions r WHERE r."postId" = p.id) AS "reactionCount",
    (SELECT count(*)::int FROM circles_app.comments cm WHERE cm."postId" = p.id) AS "commentCount"`,
    from: `FROM circles_app.posts p
    LEFT JOIN circles_app.circles c ON c.id = p."circleId"
    LEFT JOIN circles_app.profiles ap ON ap."userId" = p."authorId"`,
    where: `${VISIBLE_OWN_POST}
    AND ($1::int IS NULL OR p."circleId" = $1)
    AND (p."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
    AND ($3::text = '' OR p.text ILIKE $4 ESCAPE '\\')`,
    orderBy: `p."createdAt" DESC, p.id DESC`,
  },
  streams: {
    select: `SELECT s.id, s.title, s."circleId" AS "circleId", s.thumbnail, s.status::text AS status,
    s."createdAt" AS "createdAt", s."endedAt" AS "endedAt",
    (SELECT count(*)::int FROM circles_app."liveViewers" lv
    WHERE lv."streamId" = s.id AND lv."leftAt" IS NULL
    AND lv."lastSeenAt" > now() - interval '${VIEWER_LEASE_SECONDS} seconds') AS "activeViewerCount"`,
    from: `FROM circles_app.streams s
    LEFT JOIN circles_app.circles c ON c.id = s."circleId"
    LEFT JOIN circles_app.profiles hp ON hp."userId" = s."hostId"`,
    where: `${VISIBLE_STREAM}
    AND ($1::int IS NULL OR s.id = $1)
    AND (s."circleId" IS NULL OR c.privacy = 'public' OR $2::boolean)
    AND ($3::text = '' OR s.title ILIKE $4 ESCAPE '\\')`,
    orderBy: `s."createdAt" DESC, s.id DESC`,
  },
  memberships: {
    select: `SELECT m.id, m."circleId" AS "circleId", m."userId" AS "userId", m.role::text AS role,
    m."createdAt" AS "createdAt", m."updatedAt" AS "updatedAt", p.name, p.handle, p.avatar`,
    from: `FROM circles_app.memberships m
    JOIN circles_app.circles mc ON mc.id = m."circleId"
    LEFT JOIN circles_app.profiles p ON p."userId" = m."userId"`,
    where: `m."circleId" = $1::int
    AND ${sameSpaceSql('p."ageSpace"', 'mc."ageSpace"')}
    AND ($2::text = '' OR COALESCE(p.name, '') ILIKE $3 ESCAPE '\\' OR COALESCE(p.handle, '') ILIKE $3 ESCAPE '\\')`,
    orderBy: `m."createdAt" ASC, m.id ASC`,
  },
  comments: {
    select: `SELECT c.id, c."postId" AS "postId", c.text, c."createdAt" AS "createdAt", c."updatedAt" AS "updatedAt"`,
    from: `FROM circles_app.comments c
    ${postVisibilityJoins("c")}`,
    where: `c."postId" = $1::int
    AND ${VISIBLE_POST}
    AND ($2::text = '' OR c.text ILIKE $3 ESCAPE '\\')`,
    orderBy: `c."createdAt" ASC, c.id ASC`,
  },
  reports: {
    select: `SELECT r.id, r."postId" AS "postId", r.reason, r."createdAt" AS "createdAt", r."updatedAt" AS "updatedAt"`,
    from: `FROM circles_app.reports r
    ${postVisibilityJoins("r")}`,
    where: `r."postId" = $1::int
    AND ${VISIBLE_POST}
    AND ($2::text = '' OR r.reason ILIKE $3 ESCAPE '\\')`,
    orderBy: `r."createdAt" DESC, r.id DESC`,
  },
  moderationCases: {
    select: `SELECT id, "circleId" AS "circleId", "postId" AS "postId", "sourcePostId" AS "sourcePostId",
    status, "reportCount" AS "reportCount", reasons, "createdAt" AS "createdAt",
    "lastReportedAt" AS "lastReportedAt", "resolvedAt" AS "resolvedAt"`,
    from: `FROM circles_app."moderationCases" mc`,
    where: `"circleId" = $1::int
    AND ($2::text = '' OR status ILIKE $3 ESCAPE '\\')`,
    orderBy: `id DESC`,
  },
  moderationActions: {
    select: `SELECT a.id, a."caseId" AS "caseId", a.decision, a.note, a."createdAt" AS "createdAt",
    COALESCE(CASE WHEN ${sameSpaceSql('p."ageSpace"', 'cc."ageSpace"')} THEN p.name END, '') AS "reviewerName"`,
    from: `FROM circles_app."moderationActions" a
    JOIN circles_app."moderationCases" mc ON mc.id = a."caseId"
    JOIN circles_app.circles cc ON cc.id = mc."circleId"
    LEFT JOIN circles_app.profiles p ON p."userId" = a."reviewerId"`,
    where: `a."caseId" = $1::int AND ($2::text = '' OR a.decision ILIKE $3 ESCAPE '\\')`,
    orderBy: `a.id DESC`,
  },
  liveChat: {
    select: `SELECT lc.id, lc."streamId" AS "streamId", lc."userName" AS "userName", lc.avatar, lc.text, lc."createdAt" AS "createdAt"`,
    from: `FROM circles_app."liveChat" lc
    ${streamVisibilityJoins("lc")}`,
    where: `lc."streamId" = $1::int
    AND ${VISIBLE_STREAM}
    AND ($2::text = '' OR lc.text ILIKE $3 ESCAPE '\\')`,
    orderBy: `lc."createdAt" DESC, lc.id DESC`,
  },
} satisfies Record<string, ListSpec>;

export function pageRowsSql(spec: ListSpec, valueCount: number): string {
  return `${spec.select}
         ${spec.from}
         WHERE ${spec.where}
         ORDER BY ${spec.orderBy} LIMIT $${valueCount + 1} OFFSET $${valueCount + 2}`;
}

export function pageTotalSql(spec: ListSpec): string {
  return `SELECT count(*)::int AS total ${spec.from}
         WHERE ${spec.where}`;
}

// --- aggregates (no row identities) --------------------------------------------------

export const AGGREGATE_SQL = {
  activeHostLeases: `SELECT count(*)::int AS "activeLeaseCount" FROM circles_app."activeHostLeases"
         WHERE "streamId" IS NOT NULL AND "lastHeartbeatAt" > now() - interval '${HOST_LEASE_SECONDS} seconds'`,
  activityItems: `SELECT kind, count(*)::int AS total,
           count(*) FILTER (WHERE "readAt" IS NULL)::int AS unread
         FROM circles_app."activityItems" GROUP BY kind ORDER BY kind ASC`,
  bookmarks: `SELECT $1::int AS "postId", count(*)::int AS total
         FROM circles_app.bookmarks b
         ${postVisibilityJoins("b")}
         WHERE b."postId" = $1::int
           AND ${VISIBLE_POST}`,
  follows: `SELECT count(*)::int AS total,
           count(*) FILTER (WHERE "createdAt" >= current_date)::int AS "createdToday"
         FROM circles_app.follows`,
  liveViewers: `SELECT $1::int AS "streamId", count(*)::int AS "activeViewerCount"
         FROM circles_app."liveViewers" lv
         ${streamVisibilityJoins("lv")}
         WHERE lv."streamId" = $1::int AND lv."leftAt" IS NULL
           AND lv."lastSeenAt" > now() - interval '${VIEWER_LEASE_SECONDS} seconds'
           AND ${VISIBLE_STREAM}`,
  reactions: `SELECT $1::int AS "postId", r.type::text AS type, count(*)::int AS total
         FROM circles_app.reactions r
         ${postVisibilityJoins("r")}
         WHERE r."postId" = $1::int
           AND ${VISIBLE_POST}
         GROUP BY r.type ORDER BY r.type ASC`,
  socialUploads: `SELECT "mimeType" AS "mimeType", count(*)::int AS total, COALESCE(sum(bytes), 0)::bigint AS bytes,
           count(*) FILTER (WHERE "claimedAt" IS NOT NULL)::int AS claimed
         FROM circles_app."socialUploads" GROUP BY "mimeType" ORDER BY "mimeType" ASC`,
} as const;

// --- reader / authority -------------------------------------------------------------

export const LIVE_READER_SQL = `SELECT o.role AS operator_role, source_user.id AS source_user_id,
       source_user.role::text AS source_user_role
     FROM circles_admin.sessions s
     JOIN circles_admin.operators o ON o.id = s.operator_id
     LEFT JOIN circles_app.users source_user ON source_user."openId" = o.open_id
     WHERE o.id = $1::uuid
       AND o.open_id = $2
       AND s.fingerprint = $3
       AND s.app_id = $4
       AND s.revoked_at IS NULL
       AND s.expires_at > now()
       AND o.status = 'active'
     LIMIT 1`;

export const CIRCLE_MEMBERSHIP_ROLE_SQL = `SELECT role::text AS role
     FROM circles_app.memberships
     WHERE "circleId" = $1::int AND "userId" = $2::int
     LIMIT 1`;

export const CIRCLE_HOME_READ_SQL = `SELECT circles_admin.native_circle_home_read($1::uuid,$2::text,$3::text,$4::text,$5::int) AS home`;

export const SENSITIVE_READ_AUDIT_SQL = `INSERT INTO circles_admin.audit (id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note)
     VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, 'source.read', $6, $7, $8)`;

// --- native actions --------------------------------------------------------------------

/** Locks the durable session and active operator before replay lookup and effect. */
export const NATIVE_ACTIVE_SESSION_SQL = `SELECT o.id::text
       FROM circles_admin.operators o
       JOIN circles_admin.sessions s ON s.operator_id = o.id
       WHERE o.id = $1::uuid AND o.open_id = $2
         AND s.fingerprint = $3 AND s.app_id = $4::text
         AND s.revoked_at IS NULL AND s.expires_at > now()
         AND o.status = 'active'
       FOR UPDATE OF o, s`;

export const NATIVE_PRIOR_REQUEST_SQL = `SELECT action, target_id, request_digest
       FROM circles_admin.audit
       WHERE actor_operator_id = $1::uuid AND request_id = $2::uuid
       LIMIT 1`;

export const NATIVE_REPLAY_SQL = `SELECT circles_admin.native_assert_replay($1::uuid,$2::text,$3::text,$4::text,$5::text,$6::int,$7::int)`;

export const MODERATION_EVIDENCE_SOURCE_SQL = `SELECT c.id, c."circleId", c."postId", c.status::text AS status,
            c."reportCount", c.reasons,
            p.id AS "snapshotPostId", p."authorId" AS "postAuthorId", p."circleId" AS "postCircleId",
            p.text AS "postText", p."mediaType"::text AS "postMediaType",
            p."createdAt" AS "postCreatedAt", p."updatedAt" AS "postUpdatedAt"
       FROM circles_app."moderationCases" c
       LEFT JOIN circles_app.posts p ON p.id = c."postId" AND p."circleId" = c."circleId"
      WHERE c.id = $1::int AND c."circleId" = $2::int`;

export const MODERATION_EVIDENCE_INSERT_SQL = `INSERT INTO circles_admin.moderation_evidence_archive
       (id, request_id, actor_operator_id, case_id, circle_id, post_id, post_author_id,
        post_text, post_media_type, post_created_at, post_updated_at,
        case_report_count, case_reasons, decision_note, snapshot_digest)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4::int, $5::int, $6::int, $7::int,
             $8::text, $9::text, $10::timestamptz, $11::timestamptz,
             $12::int, $13::jsonb, $14::text, $15::text)`;

/** Context parameters shared by every sealed native operation ($1..$7). */
const NATIVE_CONTEXT =
  "$1::uuid, $2::text, $3::text, $4::text, $5::uuid, $6::text, $7::text";
const nativeCall = (fn: string, extra: string) =>
  `SELECT circles_admin.${fn}(${NATIVE_CONTEXT}, ${extra})`;
export const NATIVE_CALL_SQL = {
  native_profile_correct: nativeCall(
    "native_profile_correct",
    "$8::int, $9::text, $10::text, $11::text"
  ),
  native_circle_home: nativeCall(
    "native_circle_home",
    "$8::int, $9::text, $10::jsonb"
  ),
  native_circle_pin: nativeCall("native_circle_pin", "$8::int, $9::int"),
  native_membership_approve: nativeCall(
    "native_membership_approve",
    "$8::int, $9::int"
  ),
  native_membership_role: nativeCall(
    "native_membership_role",
    "$8::int, $9::int, $10::text"
  ),
  native_membership_remove: nativeCall(
    "native_membership_remove",
    "$8::int, $9::int"
  ),
  native_moderation_resolve: nativeCall(
    "native_moderation_resolve",
    "$8::int, $9::int, $10::text"
  ),
  native_stream_force_end: nativeCall("native_stream_force_end", "$8::int"),
} as const;

// --- source catalog inspection (pg_catalog only; no raw SELECT on protected tables) --------

export const SOURCE_CATALOG_SQL = {
  tables: `SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
         FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'circles_app' AND c.relkind IN ('r', 'p') ORDER BY c.relname`,
  columns: `SELECT c.relname AS table_name, a.attname AS name,
           CASE WHEN typ.typtype = 'e' THEN 'USER-DEFINED' ELSE format_type(a.atttypid, NULL) END AS type,
           pg_get_expr(ad.adbin, ad.adrelid) AS default,
           CASE a.attidentity WHEN 'a' THEN 'ALWAYS' WHEN 'd' THEN 'BY DEFAULT' ELSE NULL END AS identity,
           CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS nullable,
           typ.typname AS udt_name, typns.nspname AS udt_schema,
           CASE WHEN typ.typname IN ('varchar', 'bpchar') THEN a.atttypmod - 4 ELSE NULL END AS max_length
         FROM pg_catalog.pg_attribute a
         JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         JOIN pg_catalog.pg_type typ ON typ.oid = a.atttypid
         JOIN pg_catalog.pg_namespace typns ON typns.oid = typ.typnamespace
         LEFT JOIN pg_catalog.pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
         WHERE n.nspname = 'circles_app' AND c.relkind IN ('r', 'p')
           AND a.attnum > 0 AND NOT a.attisdropped
         ORDER BY c.relname, a.attnum`,
  constraints: `SELECT rel.relname AS table_name, con.conname AS constraint_name, con.contype AS constraint_type,
           con.convalidated AS validated, pg_get_constraintdef(con.oid, true) AS definition
         FROM pg_catalog.pg_constraint con
         JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = rel.relnamespace
         WHERE n.nspname = 'circles_app' ORDER BY rel.relname, con.conname`,
  policies: `SELECT schemaname, tablename, policyname, permissive, roles::text AS roles, cmd,
           qual, with_check
         FROM pg_catalog.pg_policies WHERE schemaname = 'circles_app'
         ORDER BY tablename, policyname`,
  enums: `SELECT ns.nspname AS schema_name, typ.typname AS type_name,
           array_agg(enum.enumlabel ORDER BY enum.enumsortorder) AS values
         FROM pg_catalog.pg_type typ
         JOIN pg_catalog.pg_namespace ns ON ns.oid = typ.typnamespace
         JOIN pg_catalog.pg_enum enum ON enum.enumtypid = typ.oid
         WHERE ns.nspname = 'circles_app'
         GROUP BY ns.nspname, typ.typname ORDER BY typ.typname`,
  indexes: `SELECT rel.relname AS table_name, idx.relname AS index_name, ind.indisunique AS is_unique,
           EXISTS (SELECT 1 FROM pg_catalog.pg_constraint con WHERE con.conindid = ind.indexrelid) AS constraint_backed,
           pg_get_indexdef(ind.indexrelid) AS definition
         FROM pg_catalog.pg_index ind
         JOIN pg_catalog.pg_class rel ON rel.oid = ind.indrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = rel.relnamespace
         JOIN pg_catalog.pg_class idx ON idx.oid = ind.indexrelid
         WHERE n.nspname = 'circles_app' ORDER BY rel.relname, idx.relname`,
  operations: `SELECT p.proname, has_function_privilege(current_user, p.oid, 'EXECUTE') AS executable
         FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'circles_admin' AND p.proname = ANY($1::text[])
         ORDER BY p.proname`,
} as const;
