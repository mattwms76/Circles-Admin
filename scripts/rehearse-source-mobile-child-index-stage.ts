// Author: Grok
import { Pool } from "pg";
import { MOBILE_SCHEMA } from "../shared/mobile-schema.generated";

/**
 * Local-only fixture alignment for the disposable app-bound rehearsal cluster.
 * This is not a migration and must never be pointed at a provider or deployment
 * database. It deliberately stages only the four current captured child indexes
 * missing from fixtures/circles-current-schema.sql's historical 70-index baseline.
 */
const socket = process.env.REHEARSAL_SOCKET;
if (!socket?.startsWith("/tmp/circles-admin-rehearsal.")) {
  throw new Error("Only disposable fixture sockets are accepted");
}
if (process.env.REHEARSE_APP_BOUND_NATIVE !== "1") {
  throw new Error("The source mobile index stage requires app-bound rehearsal");
}

const SOURCE_INDEX_TOTAL = 74;
const FIXTURE_BASELINE_INDEX_TOTAL = 70;
const CHILD_INDEXES = [
  {
    table: "messages",
    column: "authorId",
    indexName: "messages_author_idx",
    relation: "circles_app.messages",
  },
  {
    table: "comments",
    column: "authorId",
    indexName: "comments_author_idx",
    relation: "circles_app.comments",
  },
  {
    table: "reports",
    column: "reporterId",
    indexName: "reports_reporter_idx",
    relation: "circles_app.reports",
  },
  {
    table: "moderationCases",
    column: "subjectUserId",
    indexName: "moderation_cases_subject_user_idx",
    relation: 'circles_app."moderationCases"',
  },
] as const;

type SourceChildIndex = (typeof CHILD_INDEXES)[number] & {
  definition: string;
};
type CatalogIndexRow = {
  index_name: string;
  is_unique: boolean;
  is_valid: boolean;
  is_ready: boolean;
  definition: string;
};

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function sourceChildIndexes(): SourceChildIndex[] {
  const sourceIndexTotal = MOBILE_SCHEMA.tables.reduce(
    (total, table) => total + table.indexes.length,
    0
  );
  if (sourceIndexTotal !== SOURCE_INDEX_TOTAL) {
    throw new Error(
      `Current MOBILE_SCHEMA index contract must be ${SOURCE_INDEX_TOTAL}, found ${sourceIndexTotal}`
    );
  }
  if (
    CHILD_INDEXES.length !== 4 ||
    new Set(CHILD_INDEXES.map(index => index.indexName)).size !== 4
  ) {
    throw new Error(
      "Fixture index stage must contain exactly four child indexes"
    );
  }

  return CHILD_INDEXES.map(expected => {
    const table = MOBILE_SCHEMA.tables.find(
      item => item.table_name === expected.table
    );
    const index = table?.indexes.find(
      item => item.index_name === expected.indexName
    );
    const expectedDefinition = `CREATE INDEX ${expected.indexName} ON ${expected.relation} USING btree ("${expected.column}")`;
    if (!index || index.is_unique || index.constraint_backed) {
      throw new Error(
        `Current MOBILE_SCHEMA is missing the required child index ${expected.indexName}`
      );
    }
    if (normalize(index.definition) !== expectedDefinition) {
      throw new Error(
        `Current MOBILE_SCHEMA definition differs for ${expected.indexName}`
      );
    }
    return { ...expected, definition: index.definition };
  });
}

async function sourceIndexCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ count: string }>(
    `SELECT count(*)::int AS count
       FROM pg_catalog.pg_index index_meta
       JOIN pg_catalog.pg_class table_relation
         ON table_relation.oid = index_meta.indrelid
       JOIN pg_catalog.pg_namespace table_schema
         ON table_schema.oid = table_relation.relnamespace
      WHERE table_schema.nspname = 'circles_app'`
  );
  const count = Number(result.rows[0]?.count);
  if (!Number.isSafeInteger(count)) {
    throw new Error("Fixture source index count is unavailable");
  }
  return count;
}

async function installedChildIndexes(
  pool: Pool,
  indexNames: readonly string[]
): Promise<CatalogIndexRow[]> {
  const result = await pool.query<CatalogIndexRow>(
    `SELECT index_relation.relname AS index_name,
            index_meta.indisunique AS is_unique,
            index_meta.indisvalid AS is_valid,
            index_meta.indisready AS is_ready,
            pg_catalog.pg_get_indexdef(index_meta.indexrelid) AS definition
       FROM pg_catalog.pg_index index_meta
       JOIN pg_catalog.pg_class table_relation
         ON table_relation.oid = index_meta.indrelid
       JOIN pg_catalog.pg_class index_relation
         ON index_relation.oid = index_meta.indexrelid
       JOIN pg_catalog.pg_namespace table_schema
         ON table_schema.oid = table_relation.relnamespace
      WHERE table_schema.nspname = 'circles_app'
        AND index_relation.relname = ANY($1::text[])
      ORDER BY index_relation.relname ASC`,
    [indexNames]
  );
  return result.rows;
}

async function main() {
  const sourceIndexes = sourceChildIndexes();
  const pool = new Pool({
    host: socket,
    port: 55439,
    user: "postgres",
    database: "postgres",
    max: 1,
  });

  try {
    const baselineCount = await sourceIndexCount(pool);
    if (baselineCount !== FIXTURE_BASELINE_INDEX_TOTAL) {
      throw new Error(
        `Fixture source baseline must remain ${FIXTURE_BASELINE_INDEX_TOTAL} indexes before local staging, found ${baselineCount}`
      );
    }

    for (const index of sourceIndexes) {
      await pool.query(index.definition);
    }

    const stagedCount = await sourceIndexCount(pool);
    if (stagedCount !== SOURCE_INDEX_TOTAL) {
      throw new Error(
        `Local child-index stage must move the fixture from ${FIXTURE_BASELINE_INDEX_TOTAL} to ${SOURCE_INDEX_TOTAL}, found ${stagedCount}`
      );
    }

    const stagedIndexes = await installedChildIndexes(
      pool,
      sourceIndexes.map(index => index.indexName)
    );
    const expectedByName = new Map<string, SourceChildIndex>(
      sourceIndexes.map(index => [index.indexName, index])
    );
    if (
      stagedIndexes.length !== sourceIndexes.length ||
      stagedIndexes.some(index => {
        const expected = expectedByName.get(index.index_name);
        return (
          !expected ||
          index.is_unique ||
          !index.is_valid ||
          !index.is_ready ||
          normalize(index.definition) !== normalize(expected.definition)
        );
      })
    ) {
      throw new Error(
        "Local child-index stage differs from the current MOBILE_SCHEMA contract"
      );
    }

    console.log(
      "PASS local source-mobile fixture stage applied exactly four child indexes from current MOBILE_SCHEMA (70 -> 74)"
    );
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(String(error));
  process.exitCode = 1;
});
