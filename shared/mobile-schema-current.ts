import { MOBILE_SCHEMA } from "./mobile-schema.generated";
import sourceB22 from "./mobile-schema-source-b22afaf8.generated.json";
import approvedProducts from "./mobile-schema-approved-products.generated.json";
import appCatalog from "./mobile-schema-app-catalog-20261208.generated.json";

/** Explicit successor to the immutable October capture, derived from app
 * 390ac0f migrations 0016, 0024 and 0026. It grants no new data projections.
 * Readiness selects the whole successor when either inbox marker is present;
 * partial rollouts and arbitrary extra metadata still fail exact comparison.
 * The historical contract remains supported unchanged for existing deployments.
 */
export const VALIDATED_SOURCE_CONSTRAINTS = new Set([
  "circles_home_pinned_post_id_fkey",
  "circles_home_pinned_post_id_positive_check",
  "circles_home_rules_check",
  "circles_home_welcome_message_check",
  "conversations_kind_target_check",
  "follows_not_self_check",
  "messages_client_message_id_check",
  "messages_content_check",
  "profiles_onboarding_completion_check",
  "profiles_onboarding_interests_check",
  "profiles_onboarding_step_check",
]);

const inboxColumn = {
  name: "inboxCreatedXid",
  type: "bigint",
  default: "((pg_current_xact_id())::text)::bigint",
  identity: null,
  nullable: "NO",
  udt_name: "int8",
  udt_schema: "pg_catalog",
  maxLength: null,
} as const;

/**
 * 0037 added age spaces. A circle created after that migration carries a
 * non-null band; older ones stay null until their owner declares. Values are
 * the exact catalog shapes a real PostgreSQL reports for the column.
 */
const spaceColumn = {
  name: "space",
  type: "character varying",
  default: null,
  identity: "NO",
  nullable: "YES",
  udt_name: "varchar",
  udt_schema: "pg_catalog",
  maxLength: 8,
} as const;

const spaceConstraint = {
  schema_name: "circles_app",
  table_name: "circles",
  constraint_name: "circles_space_check",
  constraint_type: "c",
  validated: true,
  definition:
    "CHECK (((space IS NULL) OR ((space)::text = ANY ((ARRAY['teen'::character varying, 'adult'::character varying])::text[]))))",
} as const;

const spaceIndex = {
  table_name: "circles",
  index_name: "circles_space_idx",
  is_unique: false,
  constraint_backed: false,
  definition:
    "CREATE INDEX circles_space_idx ON circles_app.circles USING btree (space)",
} as const;

const chatIndexes = [
  {
    table_name: "liveChat",
    index_name: "live_chat_stream_created_id_idx",
    is_unique: false,
    constraint_backed: false,
    definition:
      'CREATE INDEX live_chat_stream_created_id_idx ON circles_app."liveChat" USING btree ("streamId", "createdAt" DESC, id DESC)',
  },
  {
    table_name: "liveChat",
    index_name: "live_chat_stream_user_created_idx",
    is_unique: false,
    constraint_backed: false,
    definition:
      'CREATE INDEX live_chat_stream_user_created_idx ON circles_app."liveChat" USING btree ("streamId", "userId", "createdAt" DESC)',
  },
] as const;

export const CURRENT_MOBILE_SCHEMA = {
  ...MOBILE_SCHEMA,
  // This is source-derived fixture metadata, not a new production capture.
  capturedAt: "source-390ac0f-migrations-0037",
  tables: MOBILE_SCHEMA.tables.map(table => ({
    ...table,
    columns: [
      ...table.columns,
      ...(["conversations", "messages"].includes(table.table_name)
        ? [inboxColumn]
        : []),
      ...(table.table_name === "circles" ? [spaceColumn] : []),
    ],
    constraints: [
      ...table.constraints.map(constraint =>
        VALIDATED_SOURCE_CONSTRAINTS.has(constraint.constraint_name)
          ? {
              ...constraint,
              validated: true,
              definition: constraint.definition.replace(/ NOT VALID$/, ""),
            }
          : constraint
      ),
      ...(table.table_name === "circles" ? [spaceConstraint] : []),
    ],
    indexes: [
      ...table.indexes,
      ...(table.table_name === "liveChat" ? chatIndexes : []),
      ...(table.table_name === "circles" ? [spaceIndex] : []),
    ],
  })),
};

/** Live circles_app catalog captured 8 Dec 2026: the 49-table cohort, the
 * later app tables, and users.operatorVerified / circles.paused. */
export const APP_CATALOG_CAPTURED_AT = "app-catalog-20261208-v1" as const;

const APP_CATALOG_TABLES = new Set([
  "circleEvents",
  "circleEventRsvps",
  "commentClientIds",
  "conversationMutes",
  "messageReactions",
  "messageReplies",
  "postMediaAlts",
]);

export const APP_CATALOG_MOBILE_SCHEMA = {
  ...appCatalog,
  projectRef: MOBILE_SCHEMA.projectRef,
} as const;

export function schemaForSourceColumns(
  columns: readonly Record<string, unknown>[],
  enums: readonly Record<string, unknown>[] = []
) {
  // Any later app table selects the whole live catalog, including the product
  // fields. A partial rollout still fails exact comparison.
  if (
    columns.some(
      column =>
        typeof column.table_name === "string" &&
        APP_CATALOG_TABLES.has(column.table_name)
    )
  )
    return APP_CATALOG_MOBILE_SCHEMA;
  // Either product marker selects the entire actual0062 successor. A partial
  // field rollout, altered default, missing old field or extra column still
  // fails the caller's exact comparison; never append fields permissively.
  if (
    columns.some(
      column =>
        (column.table_name === "users" && column.name === "operatorVerified") ||
        (column.table_name === "circles" && column.name === "paused")
    )
  )
    return APPROVED_PRODUCTS_MOBILE_SCHEMA;
  // These are metadata cohorts, never additions to MobileTable/data authority.
  // Inbox and circles.space also exist in the retained older27 successor, so
  // only unambiguous current49 markers select the whole new local cohort.
  const historicalNames = new Set<string>(
    MOBILE_SCHEMA.tables.map(table => table.table_name)
  );
  const currentMarker =
    columns.some(
      column =>
        (typeof column.table_name === "string" &&
          !historicalNames.has(column.table_name)) ||
        ((column.table_name === "posts" ||
          column.table_name === "socialUploads") &&
          column.name === "space")
    ) ||
    enums.some(
      item =>
        item.schema_name === "circles_app" &&
        item.type_name === "reaction_type" &&
        Array.isArray(item.values) &&
        item.values.some(value =>
          ["love", "celebrate", "support"].includes(String(value))
        )
    );
  if (currentMarker) return SOURCE_B22_MOBILE_SCHEMA;
  return columns.some(column => column.name === "inboxCreatedXid")
    ? CURRENT_MOBILE_SCHEMA
    : MOBILE_SCHEMA;
}

/** Actual59-file PostgreSQL local cohort; four external histories refused.
 * It is not a production capture, candidate commit or full-platform receipt. */
export const SOURCE_B22_MOBILE_SCHEMA = {
  ...sourceB22,
  projectRef: MOBILE_SCHEMA.projectRef,
} as const;

/** 49-table source plus the two product fields. Live databases that also have
 * the later app tables select APP_CATALOG_MOBILE_SCHEMA instead. */
export const APPROVED_PRODUCTS_MOBILE_SCHEMA = {
  ...approvedProducts,
  projectRef: MOBILE_SCHEMA.projectRef,
} as const;
