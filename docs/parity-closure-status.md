**Author:** Grok.

# App / admin / database source closure

> **Installation update (09:03 UTC, 27 October):** the owner-approved exact base admin SQL bundle is now installed, with eight FORCE-RLS tables and zero live catalog native/runtime issues. Earlier source-only/uninstalled statements below describe the pre-install proof stage. See [the production receipt and intentional RLS deltas](approved-admin-installation-20261027.md).
>
> **Later the same day:** four child foreign-key indexes, `circles_admin.review_handoffs`, and `circles_admin.read_mobile_feature_settings()` are installed. `circles_identity.provider_links` and a runtime password were already present. No operator, MFA session, deployment secret, or `reportThreshold` enforcement was created. The current app pin is `f240f632d0ee9164296e2c811a5f13f26a8ed9cd` (131 capabilities, 134 modules); the earlier `db15a9a` pin recorded 85 capabilities and 70 modules over 74 indexes. The 09:03 note is that morning's install receipt.

The source repair and verification pass is complete. App target is GitHub `8b0197e56c5457e8853559d2f23f689da270c540`, code baseline `85a84a8`, tree `bd022414b4f2e904ae7664c3f9fb49cd92960587`; admin starts from `2018355`. The app source remained read-only.

All 84 app API/transports have explicit reviewed mappings, all 27 selected source tables have scoped/aggregate/protected policies, and all eight approved native actions are accounted for. Static classification is not live end-to-end verification.

Current Supabase catalog metadata matches all 183 source field definitions and all 227 selected enum/constraint/index/RLS definitions: zero missing, added or changed definitions. All 27 source tables remain RLS-enabled. No application or identity records were inspected.

The confirmed admin repairs retire unsafe global snapshots/analytics and report overlays; preserve source-free admin-local summaries; reject protected SELECT drift; align profile UTF-16/trim/raw-handle and direct Home/moderation semantics; suppress foreign pins; preserve missing/replacement-lease force-end serialization; and canonicalize saved-query/readiness/lifecycle behavior. The independent reviewer’s minimum-handle, obsolete helper/grants and direct Home trim findings are resolved with real local PostgreSQL regressions.

Complete source verification passes: 332 tests in 45 files, TypeScript, production build, 79 combined synthetic PostgreSQL checks, standalone 12-assertion runtime boundary, executor sealing and affected-file formatting. The atomic fixture includes a preexisting harmless legacy helper and proves its retirement without broader privileges.

See [full contract and semantic scope](app-admin-parity.md), [executed verification and review resolutions](parity-verification.md) and [reviewed capability matrix](app-capability-matrix.md).

Production admin schema/roles/routines, dedicated database credential, operator enrollment, ordinary identity/optional reader activation and real-session/provider/deployment proof remain pending. No production SQL, role/grant/row, provider/account/opt-in, mobile source/deployment or publication changed. The regenerated security bundle requires new exact-payload approval; static coverage and green fixtures cannot certify operational 100% parity. Unrelated roadmap items remain tracked.
