/** Compare catalog SQL without erasing whitespace or casts inside quoted values. */
export function normalizeCatalogDefinition(value: unknown): string {
  const input = String(value ?? "");
  const parts: string[] = [];
  let outside = "";
  const flush = () => {
    parts.push(
      outside
        .replace(/\s+/g, " ")
        // Equivalent PostgreSQL varchar[] coercion renderings only; not literals.
        .replace(/::character varying::text/g, "::character varying")
        .replace(/\]::text\[\]/g, "]")
    );
    outside = "";
  };
  let i = 0;
  while (i < input.length) {
    const quote = input[i];
    const dollar =
      quote === "$"
        ? input.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0]
        : undefined;
    if (dollar) {
      flush();
      const end = input.indexOf(dollar, i + dollar.length);
      const next = end < 0 ? input.length : end + dollar.length;
      parts.push(input.slice(i, next));
      i = next;
      continue;
    }
    if (quote !== "'" && quote !== '"') {
      outside += quote;
      i++;
      continue;
    }
    const escapeString =
      quote === "'" &&
      /[eE]/.test(input[i - 1] ?? "") &&
      !/[A-Za-z0-9_$]/.test(input[i - 2] ?? "");
    flush();
    const start = i++;
    while (i < input.length) {
      if (escapeString && input[i] === "\\") {
        i = Math.min(i + 2, input.length);
      } else if (input[i] === quote && input[i + 1] === quote) {
        i += 2;
      } else if (input[i] === quote) {
        i++;
        break;
      } else {
        i++;
      }
    }
    parts.push(input.slice(start, i));
  }
  flush();
  return parts.join("").trim().replace(/;$/, "").trim();
}
