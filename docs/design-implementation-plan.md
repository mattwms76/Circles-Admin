**Author:** Grok.

# Circles Admin — phased implementation plan

Implement the design audit in six phases: repair the shared visual foundation, strengthen action review, align real workflows, improve Overview, refine mobile use, and complete release verification. Keep the Circles brand and existing authorization boundaries. This is a plan for the design findings, not an expansion into unrelated infrastructure or product backlogs.

**Status:** All six phases implemented with credential-free source and rendered verification; authenticated live/device validation remains open. **Planning baseline:** `mattwms76/Circles-Admin`, commit `87a2ac8ff4b31c4d709077f4e4c792cce51a0c37`, audited 5 December 2026. The live-workflow findings are source-derived; production behavior and activation were not verified.

Before editing, refresh the intended working branch, compare it with the audit baseline, and preserve concurrent changes. Recheck each affected finding against that source. Record baseline results for `pnpm check:all`, `pnpm test:all`, `pnpm format:check`, and `pnpm build`; an existing failure must not be misreported as caused by this work. Use isolated demo or synthetic fixtures, not production records.

## Phase 1 — theme, readability, and shared accessibility

**Outcome:** A dependable visual foundation in light and dark mode, with readable text and coherent shared controls.

### Implementation

- [x] Define semantic tokens for primary/secondary text, muted text, surfaces, borders, status treatments, and interaction states in both themes.
- [x] Replace fixed light-theme colors in metric cards, sidebar help, chart disclosures, forms, tables, badges, and related components. Check the complete stylesheet cascade rather than layering another set of conflicting overrides.
- [x] Fix the dark Overview metric totals, guide title, and chart-data disclosure first. Correct dark navigation and chart-label contrast as part of the same pass.
- [x] Move task descriptions, form help, and decision-relevant metadata toward a 14px default. Retain 12px for genuinely secondary details and preserve practical table density.
- [x] Strengthen muted text on porcelain as well as white surfaces. Check active, hover, focus, error, and selected states in both themes.
- [x] Resolve diagnostic navigation semantics. Because “All panels” is a filter-like option, prefer a labeled pressed-button group unless mutually exclusive panels are intentionally adopted. If using tabs, implement keyboard navigation and associated panels completely.
- [x] Preserve visible focus, skip navigation, chart-data disclosure, and existing responsive target improvements.

**Primary files:** `client/src/styles/{tokens,shell,dashboard,operations,workspace,design-audit}.css`; `admin/ThemeToggle.tsx`; `pages/admin/data-workspace/diagnostics-tabs.tsx`; chart components where colors are fixed inline.

### Acceptance and tests

No pale text remains on light cards in dark mode. Normal text meets at least 4.5:1 contrast and large text at least 3:1, subject to WCAG exceptions; aim above the threshold rather than relying on borderline pairs. The previously measured 1.15:1, 1.08:1, and 1.09:1 combinations are remeasured and corrected. Check theme persistence and reload, focus visibility, and diagnostic keyboard behavior. Capture representative routes in both themes, including chart labels and disclosures.

**Audit coverage:** Findings 1 and 4; diagnostic-navigation follow-up. **Dependency:** Baseline preflight only.

## Phase 2 — exact action review, draft protection, and unavailable-state clarity

**Outcome:** Operators can verify what will happen, avoid losing meaningful edits, and understand why an action cannot be used.

### Implementation

- [x] Create a shared, bounded review-summary model using data already permitted in the selected record context. Include the exact target ID, available human-readable identity, circle scope, operation, proposed change, and consequence.
- [x] Repeat that summary in the final native confirmation, not only in the initial editor. Show permitted before/after values for profile and welcome/rules changes, selected pin or membership changes, and the exact moderation decision.
- [x] Repeat case/post/circle identifiers in moderation confirmation. Describe the removal mode only when supported by the current source response; do not infer a hold or irreversibility from the demo.
- [x] Replace generic final labels such as “Apply source action” with action-specific wording. Keep a clear return-to-edit path and preserve required audit reasons.
- [x] Track dirty state in native editors. Guard Cancel, Close, Escape, and other supported dismissal paths when meaningful edits would be discarded.
- [x] Preserve the draft when only the review stage is cancelled. Clear sensitive drafts on account, mode, or scope changes; never resurrect another account’s edits.
- [x] Separate pending, role-disallowed, source-unready, and protected/self-account states. Provide a visible, action-specific explanation instead of relying only on disabled buttons or tooltips.
- [x] Preserve current server authorization, step-up verification, duplicate-request protection, and pending-state behavior. UI summaries must not become authority for an operation.

**Primary files:** `pages/admin/data-workspace/native-action-editor.tsx`; `moderation-confirmation-dialog.tsx`; `pages/admin/DataWorkspace.tsx`; `admin/ui.tsx`; `operations/TeamPage.tsx`; shared dialog code only where necessary. Reuse the Settings unsaved-change pattern rather than creating inconsistent behavior.

### Acceptance and tests

An operator can identify the exact target and proposed operation from the final confirmation alone. Review values match the submitted payload, including after edits or re-verification. Cancelling review retains the editor draft; confirming discard clears it; ordinary dismissal does not silently lose meaningful work. Account/mode/scope changes cannot reuse stale summaries or drafts. Keyboard users can discover why actions are unavailable. Existing validation, reason collection, protected-owner handling, and pending controls continue to work.

**Audit coverage:** Finding 2 and both parts of finding 7. **Dependency:** Baseline preflight; apply Phase 1 tokens when its visual foundation is available.

## Phase 3 — domain-oriented source workflows and data navigation

**Outcome:** Live work feels like administering users, circles, content, reports, and streams—not navigating a generic schema explorer.

### Implementation

- [x] Define one reusable domain-workspace shell for the five source routes. Preserve the distinct native DTOs, permission rules, and allowed operations rather than forcing demo records and live rows into a misleading common model.
- [x] Give each route a domain-specific heading, record identity, relevant filters, and supported actions. Keep technical schema/catalog information primarily in Data & schema.
- [x] Make mode differences explicit. Reuse visual patterns where possible, but clearly label demo-only behaviors. Do not add suspension, verification, pause, or other fabricated live statuses to achieve apparent parity.
- [x] Add persistent scope labels and a guided route to select or find an authorized circle/post. Use existing permitted reads. If an authorized chooser cannot be supported without backend changes, ship an explicit discovery link and exact-ID entry as the initial alternative.
- [x] Display permitted human context alongside the selected ID. Preserve exact-circle and parent-containment requirements. Clear dependent selections and pagination when scope changes.
- [x] Correct cursor-based continuation: enable Next from a valid continuation cursor even when the total is unknown. Keep offset-based logic for offset-only results, and distinguish unknown totals from exhausted results.
- [x] Separate local saved views from team-shared views in headings, help text, and save feedback. Explain what is shared without implying that sharing grants record access.
- [x] Add distinct loading, empty, error, and retry states for the shared-view library. Preserve account/role scoping and existing export limits.

**Primary files:** `App.tsx`; `pages/admin/DataWorkspace.tsx` and its subcomponents; `admin/useData.ts`; `admin/SavedViewsPanel.tsx`; relevant domain page components; shared DTOs only if needed for a deliberately scoped presentation contract.

### Acceptance and tests

All five live routes retain domain-specific task language and show only allowed fields/actions. An operator has a documented path to find and verify a scope ID. Invalid, foreign, missing, and permission-denied scopes remain appropriately restricted; broad private metadata is not exposed. Tests cover unknown total plus cursor, known total without cursor, exhausted results, empty pages, and scope/filter resets. A delayed shared-view request displays loading rather than a definitive empty library; failures offer retry. Switching accounts or roles clears stale view and record context.

Use mocked authorized responses or isolated synthetic fixtures for these checks. A metadata-only Data & schema demo remains metadata-only. Real API/schema additions, if required, are a separately identified dependency—not an automatic production migration.

**Audit coverage:** Findings 5 and 6; saved-view and pagination follow-ups. **Dependencies:** Phase 2 review/availability contracts; Phase 1 shared styles. Integrate the five routes incrementally within this phase to avoid a large, untestable replacement.

## Phase 4 — moderation-first Overview

**Outcome:** The landing page tells an operator what needs attention before emphasizing community activity.

### Implementation

- [x] Place a compact “Needs attention” section before the large activity chart. Prioritize unresolved high-priority reports and aging work when those records are legitimately available.
- [x] Show a clear review link for each permitted item and an explicit route into the relevant scoped queue.
- [x] Retain the existing aging signal and distinguish “no work” from “queue unavailable,” “not loaded,” or “outside this scope.”
- [x] Reduce the prominence of headline metrics and move the larger activity visualization lower down or primarily into Analytics.
- [x] Keep honest metric meanings, source freshness, and accessible chart-data tables.
- [x] Preserve the current live Overview’s data boundary. If its existing summary contract cannot supply authorized actionable records, show availability text and a scoped queue entry—not invented counts or an unscoped cross-circle feed.

**Primary files:** `pages/admin/Dashboard.tsx`; `ModerationTrend.tsx`; `SystemPostureStrip.tsx` where layout is affected; `styles/shell.css` and `dashboard.css`.

### Acceptance and tests

With populated demo or authorized synthetic data, specific work and a review entry are visible before the large chart at 1440×1000 and 1024×768. Priority and age ordering are deterministic. Empty, unready, error, and permission-limited cases do not falsely imply a healthy empty queue. Review links retain the correct permitted record/scope. Analytics and chart disclosures remain usable.

**Audit coverage:** Finding 3. **Dependencies:** Phase 1; Phase 3 route/context behavior for final integration. The layout can be prototyped earlier using existing demo data.

## Phase 5 — mobile task flow and responsive refinement

**Outcome:** Operators reach records and review controls sooner without losing context or accessibility.

### Implementation

- [x] Replace the exposed narrow global-search input on phones with a labeled search button opening a full-width search field. Preserve keyboard access and focus restoration; keep live section search distinct from local authorized record search.
- [x] Collapse secondary report filters behind a labeled control with an active-filter count. Keep common filters discoverable, selected state visible, and Reset filters available.
- [x] Shorten repeated demo explanations while retaining an unmistakable mode indicator and a route to fuller details.
- [x] Retain labeled stacked records. Make any remaining horizontally scrolling filter strip visibly discoverable or replace it with a layout that fits narrow widths.
- [x] Compact secondary report-review metadata and provide a stable action area where appropriate. Keep the target and consequences visible near the decision; never cover content, focused controls, or the on-screen keyboard.
- [x] Apply the same scope-selection, shared-state, and draft-protection behavior on mobile as on desktop.

**Primary files:** `App.tsx`; `admin/GlobalSearch.tsx`; relevant report/workspace components; `styles/workspace.css`, `operations.css`, and `design-audit.css`.

### Acceptance and tests

At 390×844, the initial Reports view shows its first record and a review entry sooner than the audit baseline. At 320px, every filter and action remains discoverable and operable. Search no longer forces a short page title to be truncated merely to keep its input exposed. Test the report editor with keyboard open, long content, validation errors, and dirty-draft dismissal. Aim for 44px touch targets on important mobile controls while evaluating WCAG AA’s separate 24px minimum and exceptions accurately. Non-excepted content reflows without unnecessary two-dimensional scrolling.

**Audit coverage:** Finding 8. **Dependencies:** Phases 1–4 for final acceptance, so the mobile pass refines the new workflows rather than polishing layouts that will be replaced.

## Phase 6 — integrated regression, evidence, and delivery

**Outcome:** A verified design improvement with explicit remaining limitations—not a screenshot-only completion claim.

### Implementation and release checks

- [x] Re-run `pnpm check:all`, `pnpm test:all`, `pnpm format:check`, and `pnpm build` against the integrated source. Add targeted UI/contract tests alongside existing suites.
- [x] Exercise the 11 routes at representative desktop and narrow widths in both themes. Use populated, empty, loading, failed, unready, and permission-limited cases where applicable.
- [x] Verify keyboard navigation, dialog focus/restore behavior, search, diagnostic navigation, validation announcements, and dirty-draft handling.
- [x] Test the existing owner/admin/moderator/analyst differences and source-circle authority independently. A console role must not imply native membership or platform authority.
- [x] Capture before/after screenshots for dark Overview, moderation-first Overview, phone Reports, final confirmation, and scoped-selection entry. Record measured contrast for the affected pairs.
- [x] Review cross-component integration once, fix confirmed regressions, and rerun affected checks rather than repeating broad audits indefinitely.
- [x] Record the exact final source commit/tree, commands and outcomes, resolved findings, and any blocked requirements.
- [x] Save changes through the repository’s authorized workflow. Keep commit, push, CI, deployment, and production activation separate; do not claim any action without its actual receipt and results.

### Completion gate

Every checklist item is either implemented with evidence or explicitly blocked with a named dependency and a smallest safe alternative. Visual and synthetic tests establish design/source behavior, not production activation. If authenticated live validation is unavailable, retain it as an open verification item. This plan does not authorize live migrations, new production data, deployment, or expansion of source permissions.

**Dependencies:** All implementation phases. Tests are added during each phase; this is their integrated completion gate, not the first time testing begins.

## Sequencing and ownership

Phase 1 and the logic portion of Phase 2 can proceed in parallel when file ownership is separated. Phase 3 follows the action-review and availability contracts. Phase 4 can be drafted using demo data while Phase 3 is underway, but its final links and live-state behavior depend on that integration. Phase 5 follows the settled shared/domain layouts. Phase 6 closes the combined work.

Keep a single integration owner for `App.tsx`, shared DTOs, and stylesheet assembly. Parallel implementation should use exclusive file ownership or isolated branches; multiple developers should not independently append competing global CSS overrides.

## Coverage checklist

- [x] Audit 1 — dark theme: Phase 1.
- [x] Audit 2 — exact final confirmation: Phase 2.
- [x] Audit 3 — moderation-first Overview: Phase 4.
- [x] Audit 4 — readability and light-surface contrast: Phase 1.
- [x] Audit 5 — demo/live task-model consistency: Phase 3.
- [x] Audit 6 — guided scope/ID selection: Phase 3.
- [x] Audit 7 — draft protection and unavailable-action explanations: Phase 2.
- [x] Audit 8 — mobile density, search, filters, and review: Phase 5.
- [x] Saved-view scope and loading follow-up: Phase 3.
- [x] Diagnostic navigation follow-up: Phase 1.
- [x] Cursor/unknown-total pagination follow-up: Phase 3.
- [x] Integrated verification and evidence for all findings: Phase 6.

## References

[1]: https://github.com/mattwms76/Circles-Admin/tree/87a2ac8ff4b31c4d709077f4e4c792cce51a0c37 "Audited Circles Admin source snapshot"
[2]: https://www.w3.org/TR/WCAG22/#contrast-minimum "WCAG 2.2 Contrast Minimum"
[3]: https://www.w3.org/WAI/WCAG22/Understanding/reflow.html "W3C Understanding Reflow"
[4]: https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html "W3C Understanding Target Size Minimum"

Source inputs: the Circles Admin design audit and its source-only workflow notes, produced in this task on 5 December 2026. The contrast, reflow, and target-size acceptance criteria use the references above. [1] [2] [3] [4]

## Implementation receipt

Implemented 5 December 2026. See `design-implementation-results.md` for integrated evidence, repaired lifecycle seams, and explicit live/device limitations. Historical production gates remain open; implementation completion does not imply deployment or activation.
