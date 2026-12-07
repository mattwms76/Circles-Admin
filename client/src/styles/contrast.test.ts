// Author: Grok
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/**
 * Numeric CSS-fixture regression, not an axe/browser conformance claim.
 * jsdom does not resolve custom properties or interactive pseudo-classes. Resolve
 * the actual theme declarations, then let its CSSOM/DOM apply the imported rules.
 * State attributes and child fixtures stand in for hover/focus/placeholder and
 * pseudo-elements solely inside this test; production selectors are unchanged.
 * The integration browser sweep still covers layout, forced colors and real focus.
 */
const styleDirectory = resolve(process.cwd(), "client/src/styles");
const source = readFileSync(
  resolve(styleDirectory, "../index.css"),
  "utf8"
).matchAll(/@import "\.\/styles\/(.+?)";/g);
const stylesheet = Array.from(source, ([, name]) =>
  readFileSync(resolve(styleDirectory, name), "utf8")
)
  .join("\n")
  .replace(/@import[^;]+;/g, "")
  .replace(/@custom-variant[^;]+;/g, "")
  .replace(/@theme inline\s*\{[^}]*\}/g, "");

function installTheme(dark: boolean) {
  document.documentElement.className = dark ? "dark" : "";
  const tokens: Record<string, string> = {};
  for (const [, selector, declarations] of stylesheet.matchAll(
    /(:root(?:\.dark)?)\s*\{([^}]+)\}/g
  )) {
    if (selector === ":root.dark" && !dark) continue;
    for (const [, name, value] of declarations.matchAll(
      /(--[\w-]+):\s*([^;]+);/g
    )) {
      tokens[name] = value.trim();
    }
  }
  function resolve(value: string): string {
    return value.replace(
      /var\((--[\w-]+)(?:,\s*([^()]+))?\)/g,
      (_, name, fallback) => {
        if (!(name in tokens) && !fallback)
          throw new Error(`Unresolved CSS token ${name}`);
        return resolve(tokens[name] ?? fallback);
      }
    );
  }
  const style = document.createElement("style");
  style.dataset.contrastFixture = "true";
  style.textContent = resolve(stylesheet)
    .replace(/:hover/g, "[data-hover]")
    .replace(/:focus-visible/g, "[data-focus-visible]")
    .replace(/:focus-within/g, "[data-focus-within]")
    .replace(/:focus(?![-\w])/g, "[data-focus]")
    .replace(/::placeholder/g, "[data-placeholder]")
    .replace(/::?before/g, " > [data-before]");
  document.head.append(style);
  return { style, tokens };
}

type Color = [number, number, number, number];
function color(css: string): Color {
  const match = css.match(/^rgba?\(([^)]+)\)$/);
  if (match) {
    const [r, g, b, a = 1] = match[1].split(",").map(Number);
    return [r, g, b, a];
  }
  if (css === "transparent") return [0, 0, 0, 0];
  if (/^#[\da-f]{3}$/i.test(css))
    css = `#${css
      .slice(1)
      .split("")
      .map(c => c + c)
      .join("")}`;
  if (/^#[\da-f]{6}$/i.test(css)) {
    return [
      parseInt(css.slice(1, 3), 16),
      parseInt(css.slice(3, 5), 16),
      parseInt(css.slice(5, 7), 16),
      1,
    ];
  }
  throw new Error(`Unresolved/non-color CSS value: ${css}`);
}
function composite(fg: Color, bg: Color): Color {
  const alpha = fg[3] + bg[3] * (1 - fg[3]);
  return [0, 1, 2]
    .map(i => (fg[i] * fg[3] + bg[i] * bg[3] * (1 - fg[3])) / alpha)
    .concat(alpha) as Color;
}
function luminance(rgb: Color) {
  return rgb.slice(0, 3).reduce((sum, channel, i) => {
    const value = channel / 255;
    const linear =
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][i];
  }, 0);
}
function ratio(fg: Color, bg: Color) {
  const values = [luminance(composite(fg, bg)), luminance(bg)].sort(
    (a, b) => a - b
  );
  return (values[1] + 0.05) / (values[0] + 0.05);
}
function background(element: Element | null): Color {
  if (!element) return [255, 255, 255, 1];
  const current = color(getComputedStyle(element).backgroundColor);
  return current[3] === 1
    ? current
    : composite(current, background(element.parentElement));
}
function fixture(html: string) {
  document.body.innerHTML = html;
  const element = document.querySelector<HTMLElement>("[data-test]");
  if (!element) throw new Error("Missing contrast fixture target");
  return element;
}
function textContrast(element: HTMLElement) {
  return ratio(color(getComputedStyle(element).color), background(element));
}

afterEach(() => {
  document
    .querySelectorAll("[data-contrast-fixture]")
    .forEach(style => style.remove());
  document.body.innerHTML = "";
  document.documentElement.className = "";
});

// These are the unique operational failure families recorded in AUD-10, plus
// enabled controls, tinted notices and dark/hover surfaces absent from that scan.
const textFixtures = {
  "workspace label":
    '<aside class="sidebar"><span class="workspace-label" data-test>ADMIN WORKSPACE</span></aside>',
  "nav section":
    '<aside class="sidebar"><div class="nav-section-label" data-test>Management</div></aside>',
  "enabled navigation":
    '<aside class="sidebar"><a class="nav-item" data-test>Users</a></aside>',
  "active navigation":
    '<aside class="sidebar"><a class="nav-item active" data-test>Users</a></aside>',
  "navigation hover":
    '<aside class="sidebar"><a class="nav-item" data-hover data-test>Users</a></aside>',
  "active navigation hover":
    '<aside class="sidebar"><a class="nav-item active" data-hover data-test>Users</a></aside>',
  "guide copy":
    '<aside class="sidebar"><div class="care-card"><p data-test>Roles, decisions and escalation steps.</p></div></aside>',
  "guide action":
    '<aside class="sidebar"><div class="care-card"><button data-test>Open guide</button></div></aside>',
  "help action":
    '<aside class="sidebar"><button class="sidebar-help" data-test>Help and resources</button></aside>',
  "operator role":
    '<aside class="sidebar"><button class="operator-profile"><small data-test>Moderator</small></button></aside>',
  "operator initials":
    '<aside class="sidebar"><span class="operator-avatar" data-test>Do</span></aside>',
  "topbar initials":
    '<header class="topbar"><button class="topbar-avatar" data-test>Do</button></header>',
  breadcrumb:
    '<header class="topbar"><div class="topbar-left"><div class="breadcrumb" data-test>Workspace</div></div></header>',
  "search shortcut":
    '<header class="topbar"><div class="global-search"><kbd data-test>⌘ K</kbd></div></header>',
  eyebrow:
    '<div class="page-heading"><div><p class="eyebrow" data-test>COMMUNITY OVERVIEW</p></div></div>',
  "page description":
    '<div class="page-heading"><div><p data-test>Review community activity.</p></div></div>',
  "heading date": '<div class="heading-date" data-test>5 December 2026</div>',
  "footer copy":
    '<footer class="dashboard-foot"><span data-test>Built with care</span></footer>',
  "table header":
    '<div class="panel"><table class="data-table"><thead><tr><th data-test>Status</th></tr></thead></table></div>',
  "status text":
    '<div class="panel"><table class="data-table"><tbody><tr><td><span class="status-inline" data-test>In review</span></td></tr></tbody></table></div>',
  "rank number":
    '<div class="panel"><a class="circle-rank"><span class="rank-number" data-test>1</span></a></div>',
  "neutral badge":
    '<div class="panel"><span class="badge badge-neutral" data-test>Pending</span></div>',
  "success badge":
    '<div class="panel"><span class="badge badge-green" data-test>Active</span></div>',
  "coral badge":
    '<div class="panel"><span class="badge badge-coral" data-test>High</span></div>',
  "warning badge":
    '<div class="panel"><span class="badge badge-amber" data-test>Review</span></div>',
  "table metadata":
    '<div class="panel"><table class="data-table"><tbody><tr><td><small data-test>Moderator</small></td></tr></tbody></table></div>',
  "View action":
    '<div class="panel"><table class="data-table"><tbody><tr><td><button class="btn btn-ghost" data-test>View</button></td></tr></tbody></table></div>',
  "avatar fallback":
    '<div class="panel"><div class="person"><span class="avatar"><span data-test>AM</span></span></div></div>',
  "content heading":
    '<article class="content-card"><div class="content-card-body"><h3 data-test>Community update</h3></div></article>',
  "period label":
    '<div class="panel"><div class="period-row"><span data-test>Today</span></div></div>',
  "permission description":
    '<article class="permission-card"><p data-test>Can review reports</p></article>',
  "input suffix":
    '<div class="panel"><div class="input-suffix"><input class="input"><span data-test>MB</span></div></div>',
  "selected table detail":
    '<div class="panel"><button class="parity-table-option active"><span><small data-test>Source records</small></span></button></div>',
  "empty state title":
    '<div class="panel"><div class="empty-state"><strong data-test>Live data only</strong></div></div>',
  "field label":
    '<div class="panel"><label class="field-label" data-test>Reason</label></div>',
  "field help":
    '<div class="panel"><small class="field-help" data-test>Explain the decision</small></div>',
  "table note":
    '<div class="panel"><table class="data-table"><tbody><tr><td class="table-note" data-test>Review before changing</td></tr></tbody></table></div>',
  "form error":
    '<div class="panel"><p class="form-error" data-test>Request failed</p></div>',
  "source warning":
    '<div class="parity-issues" data-test>Source writes unavailable</div>',
  "dialog description":
    '<div data-slot="dialog-content"><p data-slot="dialog-description" data-test>Confirm this action</p></div>',
  "search result detail":
    '<div class="search-results"><button><span><small data-test>Users workspace</small></span></button></div>',
  "inactive enabled tab":
    '<div class="panel"><div class="tabs"><button class="tab" data-test>All users</button></div></div>',
  "active tab":
    '<div class="panel"><div class="tabs"><button class="tab active" data-test>All users</button></div></div>',
  "enabled primary":
    '<div class="panel"><button class="btn btn-primary" data-test>Save</button></div>',
  "enabled secondary":
    '<div class="panel"><button class="btn btn-secondary" data-test>Cancel</button></div>',
  "enabled destructive":
    '<div class="panel"><button class="btn btn-danger" data-test>Confirm</button></div>',
  "quiet destructive":
    '<div class="panel"><button class="btn btn-danger-quiet" data-test>Suspend</button></div>',
  "text link hover":
    '<div class="panel"><a class="text-link" data-hover data-test>View all</a></div>',
  "primary hover":
    '<div class="panel"><button class="btn btn-primary" data-hover data-test>Save</button></div>',
  "ghost hover":
    '<div class="panel"><button class="btn btn-ghost" data-hover data-test>View</button></div>',
  "quiet destructive hover":
    '<div class="panel"><button class="btn btn-danger-quiet" data-hover data-test>Suspend</button></div>',
  "selected table hover":
    '<div class="panel"><button class="parity-table-option active" data-hover><span><small data-test>Source records</small></span></button></div>',
  "filter placeholder":
    '<div class="panel"><label class="search-field"><input class="input" data-placeholder data-test placeholder="Search"></label></div>',
  "search placeholder":
    '<header class="topbar"><div class="global-search"><input data-placeholder data-test placeholder="Search"></div></header>',
};

for (const dark of [false, true]) {
  describe(`${dark ? "dark" : "light"} semantic contrast`, () => {
    it.each(Object.entries(textFixtures))(
      "%s: enabled small text >= 4.5:1",
      (_, html) => {
        installTheme(dark);
        const element = fixture(html);
        expect(textContrast(element)).toBeGreaterThanOrEqual(4.5);
      }
    );

    it.each([
      "input",
      "search-field",
      "range-picker",
      "btn btn-secondary",
      "btn btn-danger-quiet",
    ])("%s: visible enabled boundary >= 3:1", className => {
      installTheme(dark);
      const element = fixture(
        `<div class="panel"><${className === "input" ? "input" : "button"} class="${className}" data-test>Filter</${className === "input" ? "input" : "button"}></div>`
      );
      expect(
        ratio(
          color(getComputedStyle(element).borderTopColor),
          background(element)
        )
      ).toBeGreaterThanOrEqual(3);
    });

    it("keyboard focus contrasts with all adjacent semantic surfaces >= 3:1", () => {
      const { tokens } = installTheme(dark);
      const element = fixture(
        '<div class="panel"><input class="input" data-focus data-focus-visible data-test></div>'
      );
      const outline = getComputedStyle(element).outline;
      expect(outline).toContain("2px solid");
      const outlineColor = outline.match(/rgba?\([^)]+\)|#[\da-f]{3,8}/i)?.[0];
      expect(outlineColor).toBeDefined();
      for (const name of [
        "--background",
        "--card",
        "--surface-subtle",
        "--surface-hover",
        "--surface-accent",
        "--surface-warning",
      ]) {
        expect(
          ratio(color(outlineColor!), color(tokens[name]))
        ).toBeGreaterThanOrEqual(3);
      }
    });

    it("enabled switch tracks and thumbs stay distinguishable >= 3:1", () => {
      installTheme(dark);
      for (const active of [false, true]) {
        const element = fixture(
          `<div class="panel"><button class="toggle" aria-checked="${active}" data-test><span data-before></span></button></div>`
        );
        const track = color(getComputedStyle(element).backgroundColor);
        const thumb = element.querySelector<HTMLElement>("[data-before]")!;
        expect(
          ratio(track, background(element.parentElement))
        ).toBeGreaterThanOrEqual(3);
        expect(
          ratio(color(getComputedStyle(thumb).backgroundColor), track)
        ).toBeGreaterThanOrEqual(3);
      }
    });

    it("inactive tabs are enabled readable controls, not disabled-opacity controls", () => {
      installTheme(dark);
      const enabled = fixture(textFixtures["inactive enabled tab"]);
      expect(enabled.matches(":disabled")).toBe(false);
      expect(Number(getComputedStyle(enabled).opacity || 1)).toBe(1);
      expect(textContrast(enabled)).toBeGreaterThanOrEqual(4.5);
      const disabled = fixture(
        '<div class="panel"><button class="btn btn-ghost" disabled data-hover data-test>View</button></div>'
      );
      expect(disabled.matches(":disabled")).toBe(true);
      expect(Number(getComputedStyle(disabled).opacity)).toBeLessThan(1);
      // Disabled controls are intentionally inactive; do not count them as a text pass.
    });
  });
}
