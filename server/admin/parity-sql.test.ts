import { describe, expect, it } from "vitest";
import {
  AGGREGATE_SQL,
  LIST_SPECS,
  NATIVE_CALL_SQL,
  NATIVE_FUNCTIONS,
  pageRowsSql,
  pageTotalSql,
  type ListSpec,
} from "./parity-sql";

describe("source SQL definitions", () => {
  const specs = Object.entries(LIST_SPECS) as Array<[string, ListSpec]>;

  it.each(specs)(
    "%s: rows and total share one FROM/WHERE and page after the caller values",
    (_name, spec) => {
      const rows = pageRowsSql(spec, 3);
      const total = pageTotalSql(spec);
      expect(rows).toContain(spec.where);
      expect(total).toContain(spec.where);
      expect(rows).toContain(spec.from);
      expect(total).toContain(spec.from);
      expect(rows).toMatch(/LIMIT \$4 OFFSET \$5$/);
    }
  );

  it("binds every value and never splices caller text", () => {
    for (const sql of Object.values(AGGREGATE_SQL)) {
      expect(sql).not.toMatch(/\$\{/);
    }
  });

  it("has exactly one call statement per sealed native function", () => {
    expect(Object.keys(NATIVE_CALL_SQL).sort()).toEqual(
      [...NATIVE_FUNCTIONS].sort()
    );
    for (const [name, sql] of Object.entries(NATIVE_CALL_SQL)) {
      expect(sql).toContain(`circles_admin.${name}(`);
    }
  });
});
