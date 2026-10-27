# Applied live migrations — 27 October 2026

Historical copies of statements already recorded in `supabase_migrations.schema_migrations` for project `vvclcsqletcxzoaayqzq`. They are not a runner input. Do not execute them again.

The copies through `20261027134632` are in this directory. Later applied names, including the child indexes, review handoffs, and mobile feature reader, are recorded in the live history as:

- `20261027140026` `circles_daily_health_actual_db09_names_20261027`
- `20261027142233` `audit_remediation`
- `20261027142500` `drop_duplicate_pinned_post_index`
- `20261027145530` `circles_email_identity`
- `20261027145531` `member_features`
- `20261027162827` `circles_force_rls_and_receipt_key`
- `20261027162915` `circles_app_fk_child_indexes_20261027`
- `20261027162934` `circles_admin_review_handoffs_20261027`
- `20261027162936` `circles_admin_mobile_feature_reader_20261027`

`postPublishReceipts` no longer has two indexes on the same `(actorId, operationId)` key. The unique actor/operation index remains, `post_publish_receipts_post_idx` covers `postId`, and the primary key is a surrogate `id`.
