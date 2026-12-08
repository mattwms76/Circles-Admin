**Author:** Grok.

# Documentation guide

Start with the repository [README](../README.md) for setup, commands and the source-only operational boundaries. This index helps distinguish current implementation contracts from historical receipts; it does not approve deployment or SQL installation.

## Current implementation and operation

| Topic                                                                           | Primary document                                                                                      |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Day-to-day use: roles, pages, safety queue and sessions                         | [Operator guide](operator-guide.md)                                                                   |
| Audit findings, implemented fixes and remaining activation gates                | [Audit remediation plan](audit-remediation-plan.md)                                                   |
| Remaining G01–G29 implementation and acceptance boundaries                      | [Remaining feature implementation plan](remaining-features-implementation-plan.md)                    |
| Deployment configuration and supported settings                                 | [Administrator deployment runbook](admin-deployment-runbook.md)                                       |
| Production activation prerequisites and approval boundaries                     | [Production activation](production-activation.md)                                                     |
| Supported recent-MFA evidence                                                   | [Recent MFA contract](recent-mfa-contract.md)                                                         |
| Trusted proxy identity and admission limits                                     | [Proxy admission contract](proxy-admission-contract.md)                                               |
| Isolated PostgreSQL validation, cleanup and removal-hold gates                  | [Database rehearsal contract](database-removal-hold-rehearsal.md)                                     |
| Current app/admin capabilities and source mapping                               | [App/admin parity](app-admin-parity.md) and [capability matrix](app-capability-matrix.md)             |
| Current hardened-stack synthetic backup/restore                                 | [Current-stack backup and recovery](current-stack-backup-recovery.md)                                 |
| Historical baseline-only backup rehearsal                                       | [Baseline backup drill](admin-backup-drill.md)                                                        |
| Existing administrator enhancements                                             | [Enhancements](admin-enhancements.md)                                                                 |
| Security and advisor follow-ups (leaked passwords, first owner, invite preview) | [Security follow-ups](security-followups-20261207.md)                                                 |
| Operator workflow extensions and migration 0014                                 | [Workflow extensions](workflow-extensions.md) and [announcements contract](announcements-contract.md) |
| Deferred product work                                                           | [Phase 2/3 backlog](phase2-phase3-detailed-backlog.md)                                                |

Use current source checks (`pnpm check:all`, `pnpm test:all`, `pnpm format:check`, `pnpm build`) and the complete local PostgreSQL inventory (`pnpm check:db`) rather than historical test counts. A passing synthetic drill does not certify real provider accounts, installed production metadata, native devices or external CI.

## Historical evidence and prepared SQL

Dated cleanup, merge, release, audit and installation reports describe the source and boundaries of their original runs. They are retained as evidence, not refreshed certification. In particular, the [27 October cleanup](codebase-cleanup-20261027.md), [Cursor merge](cursor-admin-merge-20261027.md) and [installation receipt](approved-admin-installation-20261027.md) must not be read as acceptance of the current worktree or installer bytes.

Captured JSON/schema inventories and files under [`integration/`](../integration/) retain their provenance and exact bytes. Prepared SQL is not an automatic migration; imported applied statements are not instructions to replay them. Keep the historical installer-hash discrepancy and the removal-hold schema/restoration-replay gates explicit. Follow the current production runbooks and obtain the required owner approval before any live operation.
