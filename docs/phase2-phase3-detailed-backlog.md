**Author:** Grok.

# Circles Admin — Detailed Phase 2 and Phase 3 Fixes

Scope: follow-on work from the audit pinned to `ec8ca9a`. Phase 0/1 source fixes are completed and locally verified separately; this document does not authorize the implementation or production activation of Phase 2/3. The Phase 0 contract now selects fail-closed source-parity readiness for live data reads, plus fresh actor/session/resource authorization.

**Effort:** S = up to half a working day; M = 0.5–2 working days. Estimates are per item for one developer and exclude approval waits; overlapping work must not be summed as a delivery promise.

## Phase 2

Implement the selected saved-read contract and correct bounded lifecycle, diagnostic, cursor, and handoff-semantics outcomes.

### SV-01 — Saved load bypasses workspace read readiness and can report success while source is not ready

**Priority:** P2 · **Effort:** M · **Evidence:** reproduced

**Implementation:** After Phase 0 contract decision, centralize read readiness across live/schema/role/table/scope, reject before pending saved load, recheck before requestPage, and present a disabled accessible Load state. If readiness is hard, add bounded/cached direct data-route enforcement.

**Acceptance criteria:**

- No data request or Loaded notice while schema is pending/not ready.
- Readiness invalidation rejects the precise pending load.
- Ready state succeeds; direct data behavior conforms to selected contract while session/role/scope denials remain.

**Prerequisites:** Phase 0 hard-blocker decision.

**Source evidence:** [`client/src/pages/admin/DataWorkspace.tsx`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/client/src/pages/admin/DataWorkspace.tsx#L1064-L1093); [`server/admin/parity-service.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/parity-service.ts#L195-L241)

### SV-02 — Whitespace in saved query yields a success notice but hides returned page

**Priority:** P2 · **Effort:** S · **Evidence:** reproduced

**Implementation:** Retain type/128-code-point checks, then canonicalize saved q with rawQ.trim(); pass effective query defensively and save aggregate query as empty.

**Acceptance criteria:**

- Save/read of q=' saved ' is canonical 'saved'.
- Saved request sends q=saved, renders row, then reports success.
- Whitespace-only, aggregate, and pending-context cases remain correct.

**Source evidence:** [`client/src/pages/admin/DataWorkspace.tsx`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/client/src/pages/admin/DataWorkspace.tsx#L1078-L1093); [`shared/enhancements/saved-views.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/shared/enhancements/saved-views.ts#L74-L142)

### HD-02 — An advisory claim may remain unreclaimable after assignee loses usable provider/session authority

**Priority:** P2 · **Effort:** M · **Evidence:** conditional-risk

**Implementation:** First decide/document claim durability semantics. If no usable session means abandoned, stale cleanup deletes only when the assignee has no current unrevoked/unexpired session satisfying supabase_session_allowed.

**Acceptance criteria:**

- A second exact-circle reviewer reclaims after the only usable provider/session is invalidated.
- A valid second session retains the claim; self/foreign/final-decision denials stay intact.

**Prerequisites:** Product decision on session-loss reclaim semantics.

**Source evidence:** [`drizzle/migrations/0004_admin_review_handoffs.sql`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/drizzle/migrations/0004_admin_review_handoffs.sql#L62-L77); [`server/admin/review-handoffs.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/review-handoffs.ts#L244-L268)

### SD-01 — Parity producer categories are misclassified or under-classified in sanitized diagnostics

**Priority:** P2 · **Effort:** S · **Evidence:** source-confirmed

**Implementation:** Map unexpected enum to a sanitized read-blocking inventory diagnostic and explicitly map unexpected column/constraint/index literals before generic fallback. Never return raw identifiers.

**Acceptance criteria:**

- Producer-shaped strings map to expected sanitized code/group/read blocker/remediation.
- No enum/column/constraint/index identifier leaks; arbitrary bearer/SQL/function strings retain generic sanitization.

**Source evidence:** [`server/admin/parity-service.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/parity-service.ts#L1549-L1570); [`server/admin/schema-drift.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/schema-drift.ts#L367-L542)

### AUD-SES-03 — Team cursor issuance rejects PostgreSQL-valid non-v1-v5 UUID ordering keys

**Priority:** P3 · **Effort:** S · **Evidence:** conditional-risk

**Implementation:** Accept canonical hyphenated PostgreSQL UUID text without version/variant restriction while retaining fixed encrypted plaintext, AES-GCM validation, and session/operator binding.

**Acceptance criteria:**

- A 101-operator fixture ending page one in UUIDv7 yields valid cursor and exact page-two seek.
- Tampered-cursor rejection remains.

**Source evidence:** [`server/admin/session-controls.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/session-controls.ts#L29-L31)

## Phase 3

Bound pre-auth provider work, restore compact-modal ownership, preserve demo behavior across tabs, map reader failures accurately, and drain gracefully.

### AUTHR-03 — Provider-token exchange has no source-level rate or concurrency bound

**Priority:** P2 · **Effort:** M (0.5-2 days) · **Evidence:** conditional-risk

**Implementation:** Add injectable trusted-proxy-aware per-client admission control and small global in-flight cap before provider fetch; return sanitized 429 with Retry-After and release on completion/abort/timeout.

**Acceptance criteria:**

- Over-limit/concurrent calls get 429 before fetch.
- Completion, abort, and timeout free capacity.
- Spoofed X-Forwarded-For is ignored unless explicit trusted proxy configuration exists.

**Prerequisites:** Ingress/CDN/WAF topology and approved normalized client-IP signal.

**Source evidence:** [`server/admin/routes.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/routes.ts#L121-L149); [`server/admin/supabase-auth.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/supabase-auth.ts#L194-L238)

### NAV-01 — Compact navigation modal boundary can be escaped and drawer can obscure sidebar dialogs

**Priority:** P2 · **Effort:** M · **Evidence:** reproduced

**Implementation:** Make compact navigation the single modal owner; suppress global Ctrl/Cmd+K and Escape when navigation/Radix dialog owns focus; close/handoff drawer before Help/Connection dialog focus. Do not merely raise z-index.

**Acceptance criteria:**

- Real-App DOM test retains drawer focus on shortcut and restores normal shortcut after close.
- Drawer Help/Connection removes drawer/scrim before one exposed/focused dialog.
- Approved manual mobile keyboard/touch/reflow/IME Escape/screen-reader validation.

**Prerequisites:** Manual browser/assistive-technology validation after deployment planning.

**Source evidence:** [`client/src/App.tsx`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/client/src/App.tsx#L216-L229); [`client/src/admin/AccessibleNavigation.tsx`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/client/src/admin/AccessibleNavigation.tsx#L65-L145); [`client/src/index.css`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/client/src/index.css#L1762-L1777)

### DEMO-01 — Whole-snapshot demo persistence can lose edits across independent tabs

**Priority:** P3 · **Effort:** M · **Evidence:** conditional-risk

**Implementation:** Choose/document revisioned action-based shared persistence with storage-event reconciliation/conflict state, or per-tab sessionStorage; preserve current same-tab ref behavior and never reuse demo storage as live authority/audit.

**Acceptance criteria:**

- Two independent mounts preserve both changes or surface defined conflict/reload state.
- Synthetic sequential actions and Users batch remain correct.

**Prerequisites:** Product choice for cross-tab versus per-tab demo behavior.

**Source evidence:** [`client/src/admin/useAdmin.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/client/src/admin/useAdmin.ts#L6-L34); [`client/src/admin/demo.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/client/src/admin/demo.ts#L399-L548)

### DA-ERROR-01 — Reader database failures are incorrectly reported as conflicts

**Priority:** P2 · **Effort:** S · **Evidence:** source-confirmed

**Implementation:** Split native from reader error translation: preserve explicit/native 400/403/404/409 but map raw reader permission, connection, and timeout errors to fixed no-detail 503/no-store.

**Acceptance criteria:**

- Stub reader/session/scope/page timeout, permission, and connection failures yield 503/no-store with no detail.
- Native error-mapping tests retain expected behavior.

**Source evidence:** [`server/admin/parity-service.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/parity-service.ts#L151-L193); [`server/admin/config.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/admin/config.ts#L129-L141)

### DQR-06 — Termination lacks request drain and database-pool shutdown coordination

**Priority:** P2 · **Effort:** M · **Evidence:** source-confirmed

**Implementation:** Extract testable lifecycle coordinator: first SIGTERM/SIGINT marks draining/unready, calls server.close, awaits bounded drain, closes pool once, and exits; second signal or timeout forces exit. Clear timers/listeners and align host grace.

**Acceptance criteria:**

- Injected server/pool/clock/process tests prove first-signal order, once-only behavior, timeout fallback, and close-error safety.
- Credential-free child-process held-request test proves readiness refusal and bounded exit.
- Approved deployment validates host grace and redacted lifecycle telemetry.

**Prerequisites:** Hosting termination-grace and load-balancer behavior.

**Source evidence:** [`server/_core/index.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/_core/index.ts#L10-L50); [`server/db.ts`](https://github.com/mattwms76/Circles-Admin/blob/ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c/server/db.ts#L42-L46)

## Verification and activation boundary

Use synthetic/injected provider, DOM, HTTP and local PostgreSQL tests. Capture negative cases and cleanup, and distinguish source verification from real-provider/native/assistive-technology evidence. Retain current demo/live separation and exact resource permissions. Any live migration, provider/account change, app feature opt-in or deployment requires its separately reviewed authorization.
