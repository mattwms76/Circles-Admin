import { describe, expect, it } from "vitest";
import { normalizeCatalogDefinition as normalize } from "./sql-catalog-definition";

describe("catalog definition semantic precision", () => {
  it("normalizes only ordinary outside formatting and a trailing terminator", () => {
    expect(normalize("  CHECK  (value = 'A B') ;\n")).toBe(
      "CHECK (value = 'A B')"
    );
  });
  it("keeps repeated spaces inside SQL strings significant", () => {
    expect(normalize("CHECK (value = 'A  B')")).not.toBe(
      normalize("CHECK (value = 'A B')")
    );
  });
  it("keeps newlines and tabs inside SQL strings significant", () => {
    expect(normalize("CHECK (value = 'A\nB')")).not.toBe(
      normalize("CHECK (value = 'A B')")
    );
    expect(normalize("CHECK (value = 'A\tB')")).not.toBe(
      normalize("CHECK (value = 'A B')")
    );
  });
  it("preserves quoted identifiers and doubled quote escapes", () => {
    expect(normalize('CREATE INDEX i ON t ("A  B", "say""hi")')).toBe(
      'CREATE INDEX i ON t ("A  B", "say""hi")'
    );
    expect(normalize("CHECK (value = 'it''s  fine')")).toContain(
      "'it''s  fine'"
    );
  });
  it("does not normalize casts embedded inside quoted values", () => {
    expect(
      normalize("CHECK (value = '::character varying::text ]::text[]')")
    ).toContain("'::character varying::text ]::text[]'");
  });
  it("retains the narrowly accepted outside array coercion equivalence", () => {
    expect(normalize("ARRAY['active'::character varying::text]::text[]")).toBe(
      "ARRAY['active'::character varying]"
    );
  });
  it("preserves escaped quotes and whitespace in E strings", () => {
    const definition = String.raw`CHECK (value = E'it\'s  fine' AND other = 'ok')`;
    expect(normalize(definition)).toBe(definition);
  });
  it("preserves dollar-quoted bodies including formatter-looking casts", () => {
    const definition =
      "CHECK (value = $catalog$A  B ::character varying::text$catalog$)";
    expect(normalize(definition)).toBe(definition);
  });
});
