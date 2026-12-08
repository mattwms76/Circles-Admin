**Author:** Grok.

# Applied live migrations — 27 October 2026

Historical copies of statements already recorded in `supabase_migrations.schema_migrations` for project `vvclcsqletcxzoaayqzq`. They are not a runner input. Do not execute them again.

**Provenance:** these statements and installation claims were imported from `cursor/admin-panel-fixes-df17` at `909a0cf7f7534e9646d0ea320d17045efa2ea671`. The admin source merge did not query the live catalog, independently verify that history, execute these files, or authorize future execution. Preserve them as branch-reported historical evidence, not a current operational attestation.

Files in this directory are the saved copies. These later live names are recorded in history and are not copied here:

- `20261027140026` `circles_daily_health_actual_db09_names_20261027`
- `20261027142233` `audit_remediation`
- `20261027145531` `member_features`
- `20261027162827` `circles_force_rls_and_receipt_key`
- `20261027162934` `circles_admin_review_handoffs_20261027`
- `20261027162936` `circles_admin_mobile_feature_reader_20261027`

`20261027142500`, `20261027145530`, and `20261027162915` are saved in this directory as well as the copies through `20261027134632`.

`postPublishReceipts` no longer has two indexes on the same `(actorId, operationId)` key. The unique actor/operation index remains, `post_publish_receipts_post_idx` covers `postId`, and the primary key is a surrogate `id`.
