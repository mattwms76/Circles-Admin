**Author:** Grok.

# Accessibility enhancement integration

## Scope and data boundary

This enhancement is UI-only. It does not add a server route, request shape, SQL statement, client-side provider call, or persistent data contract. It uses only the `AdminSnapshot.analytics` points already passed by the authenticated console shell to `Dashboard`. Consequently, there is no new `adminDataFetch` call: existing live/demo snapshot loading and its source-role/private-data boundary remain unchanged.

No chart disclosure exposes new fields. Each row contains only the existing `AnalyticsPoint` properties (`date`, `users`, `posts`, `circles`, `engagement`, and `reports`) that already feed the visual charts. The disclosure never returns tokens, fingerprints, provider subjects, IPs, or other session data.

## Client exports and props

### `client/src/admin/ChartDataDisclosure.tsx`

Exports:

- `ChartMetric`: `users | posts | circles | engagement | reports` (derived from `AnalyticsPoint` without `date`).
- `ChartDataDisclosureProps`:
  - `id: string`
  - `title: string`
  - `points: readonly AnalyticsPoint[]`
  - `metrics: readonly ChartMetric[]`
  - `periodLabel: string`
- `ChartDataDisclosure(props)`.

It renders a native `<details>` disclosure containing a semantic table. The table caption identifies the chart and selected period; date cells use the exact existing `point.date` labels. It creates no totals or derived values.

### `client/src/admin/AccessibleNavigation.tsx`

Exports:

- `AccessibleNavigationProps`:
  - `children: React.ReactNode`
  - `open: boolean`
  - `onOpenChange(open: boolean): void`
  - `triggerRef: React.RefObject<HTMLButtonElement | null>`
  - `compact?: boolean` — a DOM-test seam only; omitted in production, where `(max-width: 760px)` matches the current stylesheet breakpoint.
- `AccessibleNavigation(props)`.

On a wide viewport it preserves the existing persistent `.sidebar`. On compact viewports it gives an open sidebar `role="dialog"`, `aria-modal="true"`, a scrim, initial focus, a Tab/Shift+Tab focus loop, Escape dismissal, and focus return to `triggerRef`. A closed compact sidebar is `inert` and `aria-hidden`, so its children are not in the tab sequence. Clicking an anchor inside an open compact navigation closes it before the existing Wouter route selection continues.

### `client/src/App.tsx`

Exports now include the existing default `App`, plus `Console` and `GlobalSearch` as focused DOM-test seams.

`GlobalSearch` props:

- `query: string`
- `setQuery(query: string): void`
- `results: Array<{ label: string; sub: string; route: string; term: string }>`
- `onSelect(result): void`

It uses a React `useId`-derived listbox ID, an input `role="combobox"`, `aria-controls`, `aria-expanded`, and `aria-activedescendant`, with result buttons exposed as `role="option"`. ArrowUp/ArrowDown change the active option, Enter selects it, and Escape closes it. Its blur handler closes only when focus leaves the containing input/result region; it has no delayed blur timer.

## Mounting seams

`Console` mounts `AccessibleNavigation` around the original sidebar contents and passes the mobile menu button ref. The existing `sidebar`, `is-open`, `mobile-scrim`, `mobile-menu`, and desktop layout class names are retained. The main workspace landmark is now `tabIndex={-1}`. The existing skip link calls `focus()` on `#main-content` after activation.

`Dashboard` mounts:

1. `#activity-chart-data` below the overview/analytics trend chart. Its metric and `points` are the current tab and `data.analytics.slice(-days)` used by `TrendChart`.
2. `#moderation-chart-data` below the analytics-only report bar chart. Its `points` are the same selected-period array used by `BarChart`.

The report bar wrapper now has an image role and descriptive label, matching the trend chart’s existing visual-chart alternative.

## Endpoints and request/response shapes

There are no new endpoints, requests, headers, responses, server services, or changes to provider/session authority. The enhancement is not a live-provider, native-mobile, or customer-data validation claim.

## Test evidence

Focused jsdom coverage is in `server/admin/accessibility.test.ts`, with `// @vitest-environment jsdom`. The file stubs `useAdmin`, MFA configuration, and Recharts measurement/rendering only; its data comes from `createDemo()` or explicit synthetic analytics points.

The following focused command passed after implementation:

```bash
npx vitest run server/admin/accessibility.test.ts --reporter=verbose
```

It reports 8 passing tests covering:

- selected-period overview chart data disclosure rows, caption, and metric switching;
- analytics report-bar data disclosure rows;
- combobox/listbox IDs, ArrowDown/Enter selection, and focus-contained blur;
- compact navigation modal semantics, focus trap, Escape return-to-trigger, inert closed state, and route-click close;
- skip-link focus on the main landmark;
- existing live-workspace logout invocation through the account dialog;
- existing labeled required/type validation controls in the synthetic Supabase MFA form seam.

The test mock intentionally does **not** exercise a real Supabase account, MFA provider, native mobile path, customer record, or server/logout revocation transport.

## Remaining integration gaps

- `client/src/index.css` is parent-owned. This unit deliberately did not edit it; the parent may append visual styles for `.chart-data-disclosure` while retaining its semantic native disclosure/table behavior and the existing coral/porcelain system.
- The parent owns final combined TypeScript, full-suite, formatting, build, and integration verification. This unit ran only the focused Vitest file and did not run a production build or full test suite.
- Browser assistive-technology/device verification, real Circles Admin/Supabase MFA, and production/native/mobile validation remain open and are not certified by the jsdom tests.
