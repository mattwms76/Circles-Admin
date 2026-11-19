/** Spreadsheet-safe CSV download used by every export in the console. */

const FORMULA_START = /^[=+@\-\t\r]/;

/**
 * Quotes every cell and neutralises spreadsheet formulas (a leading = + - @ tab
 * or CR gets an apostrophe) so exported text can never execute when opened.
 */
export function csvCell(value: unknown): string {
  let text = value == null ? "" : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

/** UTF-8 BOM (so Excel reads Unicode) + CRLF rows; columns are the union of all row keys. */
export function buildCsv(rows: Array<Record<string, unknown>>): string {
  const keys = Array.from(new Set(rows.flatMap(row => Object.keys(row))));
  return (
    "\uFEFF" +
    [
      keys.map(csvCell).join(","),
      ...rows.map(row => keys.map(key => csvCell(row[key])).join(",")),
    ].join("\r\n")
  );
}

/** Downloads the supplied rows in the browser. Local and read-only; empty input does nothing. */
export function exportCsv(
  filename: string,
  rows: Array<Record<string, unknown>>
): void {
  if (typeof document === "undefined" || rows.length === 0) return;
  const href = URL.createObjectURL(
    new Blob([buildCsv(rows)], { type: "text/csv;charset=utf-8" })
  );
  const link = document.createElement("a");
  link.href = href;
  link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
