import { describe, expect, it } from "vitest";
import { buildCsv, csvCell } from "../../client/src/admin/csv";

describe("console CSV", () => {
  it("neutralises spreadsheet formulas and escapes quotes", () => {
    expect(csvCell("=SUM(A1:A2)")).toBe(`"'=SUM(A1:A2)"`);
    expect(csvCell("+1")).toBe(`"'+1"`);
    expect(csvCell("-1")).toBe(`"'-1"`);
    expect(csvCell("@x")).toBe(`"'@x"`);
    expect(csvCell('say "hi"')).toBe(`"say ""hi"""`);
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });

  it("writes a BOM, CRLF rows and the union of all keys", () => {
    const csv = buildCsv([{ a: 1 }, { a: 2, b: "x" }]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv.slice(1).split("\r\n")).toEqual([
      '"a","b"',
      '"1",""',
      '"2","x"',
    ]);
  });
});
