import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ADMIN_TABLES,
  VERIFICATION_QUERIES,
  parseBaseline,
  validateQueriesAreReadOnly,
} from "./verify-admin-db-restore.mjs";

test("every verification statement is a read-only SELECT", () => {
  assert.deepEqual(validateQueriesAreReadOnly(), []);
});

test("every admin table gets a count query", () => {
  for (const table of ADMIN_TABLES) {
    const statement = VERIFICATION_QUERIES.tableCounts(table);
    assert.match(
      statement,
      /^SELECT count\(\*\)::int AS count FROM circles_admin\./
    );
    assert.ok(ADMIN_TABLES.includes(statement.split("circles_admin.")[1]));
  }
});

test("a write keyword in a query is reported", () => {
  const saved = VERIFICATION_QUERIES.role;
  VERIFICATION_QUERIES.role = "DELETE FROM circles_admin.audit";
  try {
    const failures = validateQueriesAreReadOnly();
    assert.ok(failures.length > 0);
    assert.ok(failures.some(failure => failure.includes("DELETE FROM")));
  } finally {
    VERIFICATION_QUERIES.role = saved;
  }
});

test("parseBaseline accepts inline JSON and rejects junk", () => {
  assert.deepEqual(parseBaseline('{"audit": 12}'), { audit: 12 });
  assert.equal(parseBaseline(undefined), null);
  assert.throws(() => parseBaseline("not json"), /JSON/);
  assert.throws(() => parseBaseline('{"nope": 1}'), /unknown table/);
  assert.throws(() => parseBaseline('{"audit": -3}'), /non-negative/);
  assert.throws(() => parseBaseline("[]"), /inline JSON or a path/);
});
