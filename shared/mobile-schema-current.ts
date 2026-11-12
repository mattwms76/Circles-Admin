import { MOBILE_SCHEMA } from "./mobile-schema.generated";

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
  capturedAt: "source-390ac0f-migrations-0027",
  tables: MOBILE_SCHEMA.tables.map(table => ({
    ...table,
    columns: [
      ...table.columns,
      ...(["conversations", "messages"].includes(table.table_name)
        ? [inboxColumn]
        : []),
    ],
    constraints: table.constraints.map(constraint =>
      VALIDATED_SOURCE_CONSTRAINTS.has(constraint.constraint_name)
        ? {
            ...constraint,
            validated: true,
            definition: constraint.definition.replace(/ NOT VALID$/, ""),
          }
        : constraint
    ),
    indexes: [
      ...table.indexes,
      ...(table.table_name === "liveChat" ? chatIndexes : []),
    ],
  })),
};

export function schemaForSourceColumns(
  columns: readonly Record<string, unknown>[]
) {
  return columns.some(column => column.name === "inboxCreatedXid")
    ? CURRENT_MOBILE_SCHEMA
    : MOBILE_SCHEMA;
}
