// Author: Grok
import { readFileSync, readdirSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { describe, expect, it } from "vitest";

const directory = resolvePath(process.cwd(), "client/src/styles");
const styles = readdirSync(directory)
  .filter(name => name.endsWith(".css"))
  .map(
    name => [name, readFileSync(resolvePath(directory, name), "utf8")] as const
  );
const tokenCss = styles.find(([name]) => name === "tokens.css")![1];

function declarations(body: string) {
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(match => [
      match[1],
      match[2].trim(),
    ])
  );
}
const light = declarations(tokenCss.match(/:root\s*\{([^}]*)\}/)![1]);
const dark = {
  ...light,
  ...declarations(tokenCss.match(/:root\.dark\s*\{([^}]*)\}/)![1]),
};
const themes = { light, dark };

function resolve(tokens: Record<string, string>, name: string): string {
  const value = tokens[name];
  if (!value) throw new Error(`Undefined semantic token ${name}`);
  const alias = value.match(/^var\((--[\w-]+)\)$/);
  return alias ? resolve(tokens, alias[1]) : value;
}
function luminance(hex: string) {
  const components = hex
    .slice(1)
    .match(/.{2}/g)!
    .map(part => {
      const channel = Number.parseInt(part, 16) / 255;
      return channel <= 0.04045
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4;
    });
  return (
    components[0] * 0.2126 + components[1] * 0.7152 + components[2] * 0.0722
  );
}
function contrast(
  tokens: Record<string, string>,
  foreground: string,
  background: string
) {
  const a = luminance(resolve(tokens, foreground));
  const b = luminance(resolve(tokens, background));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function expectContrast(
  tokens: Record<string, string>,
  foreground: string,
  background: string,
  threshold = 4.5
) {
  expect(
    contrast(tokens, foreground, background),
    `${foreground} on ${background}`
  ).toBeGreaterThanOrEqual(threshold);
}

describe.each(["light", "dark"] as const)("%s semantic theme", theme => {
  const tokens = themes[theme];
  it("keeps primary, secondary and muted text readable on every general surface and hover state", () => {
    for (const text of [
      "--text-primary",
      "--text-secondary",
      "--text-muted",
      "--chart-text",
    ])
      for (const surface of [
        "--background",
        "--surface-elevated",
        "--surface-subtle",
        "--interaction-hover",
      ])
        expectContrast(tokens, text, surface);
  });
  it("keeps status text readable on its own treatment and general card surfaces", () => {
    for (const status of [
      "success",
      "warning",
      "danger",
      "info",
      "accent",
      "neutral",
    ])
      for (const surface of [
        `--status-${status}-bg`,
        "--surface-elevated",
        "--surface-subtle",
      ])
        expectContrast(tokens, `--status-${status}-text`, surface);
  });
  it("keeps selected and solid-button text readable in active and hover states", () => {
    expectContrast(
      tokens,
      "--interaction-selected-text",
      "--interaction-selected"
    );
    expectContrast(tokens, "--primary-foreground", "--primary");
    expectContrast(tokens, "--primary-foreground", "--primary-hover");
    expectContrast(tokens, "--danger-on-solid", "--danger-solid");
    expectContrast(tokens, "--danger-on-solid", "--danger-solid-hover");
    expectContrast(tokens, "--disabled-text", "--disabled-bg");
  });
  it("provides contrast-qualified focus, control borders and chart marks", () => {
    for (const surface of [
      "--background",
      "--surface-elevated",
      "--surface-subtle",
    ])
      for (const mark of [
        "--focus-ring",
        "--border-strong",
        "--chart-coral",
        "--chart-sage",
        "--chart-sand",
        "--chart-lavender",
      ])
        expectContrast(tokens, mark, surface, 3);
  });
  it("retains existing theme aliases without fixed light colors", () => {
    expect(resolve(tokens, "--foreground")).toBe(
      resolve(tokens, "--text-primary")
    );
    expect(resolve(tokens, "--card")).toBe(
      resolve(tokens, "--surface-elevated")
    );
    expect(resolve(tokens, "--muted-foreground")).toBe(
      resolve(tokens, "--text-muted")
    );
    expect(resolve(tokens, "--canvas")).toBe(resolve(tokens, "--background"));
    expect(resolve(tokens, "--chart-tooltip-bg")).toBe(
      resolve(tokens, "--surface-elevated")
    );
  });
});

describe("consolidated stylesheet contracts", () => {
  it("contains no fixed color declarations outside the semantic token definitions", () => {
    for (const [name, css] of styles)
      expect(
        css.match(
          /^\s*(?:color|background(?:-color)?|border(?:-[\w-]+)?|outline|box-shadow|accent-color):[^;]*(?:#[\da-f]{3,8}\b|\bwhite\b|\bblack\b)/gim
        ),
        name
      ).toBeNull();
  });
  it("defines every referenced custom property and has no color-important overrides", () => {
    const defined = new Set(
      [
        ...styles
          .map(([, css]) => css)
          .join("\n")
          .matchAll(/(--[\w-]+):/g),
      ].map(match => match[1])
    );
    for (const [name, css] of styles) {
      for (const match of css.matchAll(/var\((--[\w-]+)/g))
        expect(defined.has(match[1]), `${name}: ${match[1]}`).toBe(true);
      expect(css).not.toMatch(/color:[^;]*!important/);
    }
  });
  it("fixes the audited metric, guide and disclosure surfaces at their defining rules", () => {
    const shell = styles.find(([name]) => name === "shell.css")![1];
    const dashboard = styles.find(([name]) => name === "dashboard.css")![1];
    const workspace = styles.find(([name]) => name === "workspace.css")![1];
    expect(shell.match(/\.metric-card\s*\{([^}]+)\}/)![1]).toContain(
      "background: var(--surface-elevated)"
    );
    expect(shell.match(/\.metric-card > strong\s*\{([^}]+)\}/)![1]).toContain(
      "color: var(--text-primary)"
    );
    expect(
      dashboard.match(/\[data-slot="dialog-title"\]\s*\{([^}]+)\}/)![1]
    ).toContain("color: var(--text-primary)");
    expect(
      workspace.match(/\.chart-data-disclosure\s*\{([^}]+)\}/)![1]
    ).toContain("background: var(--surface-subtle)");
  });
  it("uses readable task/help text and preserves secondary-size timestamps", () => {
    const dashboard = styles.find(([name]) => name === "dashboard.css")![1];
    for (const selector of ["field-label", "field-help", "detail-grid dd"])
      expect(
        dashboard.match(new RegExp(`\\.${selector}\\s*\\{([^}]+)\\}`))![1]
      ).toContain("font-size: var(--text-14)");
    const tokens = styles.find(([name]) => name === "tokens.css")![1];
    expect(tokens.match(/\.record-history-when\s*\{([^}]+)\}/)![1]).toContain(
      "font-size: var(--text-12)"
    );
  });
  it("collapses secondary filters only by explicit phone state and keeps review actions in flow", () => {
    const operations = styles.find(([name]) => name === "operations.css")![1];
    const mobile = styles.find(([name]) => name === "design-audit.css")![1];
    expect(operations).toMatch(
      /@media \(min-width: 641px\)[\s\S]*?\.report-secondary-filters\[hidden\],[\s\S]*?display: flex !important/
    );
    expect(mobile).toMatch(
      /@media \(max-width: 640px\)[\s\S]*?\.report-secondary-filters\[hidden\],[\s\S]*?\.report-secondary-filters\[data-open="false"\] \{\s*display: none/
    );
    expect(
      operations.match(/\.report-review-actions\s*\{([^}]+)\}/)![1]
    ).toContain("position: static");
    expect(mobile).toContain(".table-wrap:has(> .responsive-table)::after");
    expect(mobile).toContain(
      '[data-slot="dialog-content"].global-search-dialog'
    );
    expect(mobile).toContain("min-height: 44px");
  });
});
