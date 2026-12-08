/**
 * jsdom 31 applies the user-agent stylesheet, so `strong` and `small` compute
 * as `display: inline`. Accessible-name calculation inserts a space between
 * elements only when display is not inline. The production stylesheets make
 * these text parts block or flex items, which is what separates
 * "Demo workspace" from "Platform owner", a report subject from its reason,
 * and a source-table name from its field count. Tests do not load those
 * stylesheets, so mirror the display values the browser uses.
 */
export const accessibleNameStyle = `
.parity-table-option strong,
.parity-table-option small,
.operator-profile strong,
.operator-profile small,
.report-link strong,
.report-link small {
  display: block;
}
`;

export function installAccessibleNameStyles(): void {
  if (typeof document === "undefined") return;
  if (document.head.querySelector("[data-accessible-name-styles]")) return;
  const style = document.createElement("style");
  style.setAttribute("data-accessible-name-styles", "true");
  style.textContent = accessibleNameStyle;
  document.head.appendChild(style);
}
