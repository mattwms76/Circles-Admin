**Author:** Grok.

# Database read-only audit

**Observation window:** [UTC times]

**Confirmed project/environment:** [name and ID]

**Source/baseline:** [commit, schema snapshot, approved migration hash]

## Executive result

[Separate current metadata matches, actionable findings and unverified areas. State exactly whether anything was changed or user content read.]

## Scope and evidence

[Tool types, bounded/paginated catalog scope, READ ONLY transaction use, evidence directory, normalization rules, source ownership and excluded data/services.]

## Verified contract

| Category                   | Captured/approved | Observed | Differences/limits |
| -------------------------- | ----------------- | -------- | ------------------ |
| Tables and RLS flags       |                   |          |                    |
| Columns                    |                   |          |                    |
| Constraints and validation |                   |          |                    |
| Indexes and enums          |                   |          |                    |
| Triggers/functions         |                   |          |                    |
| Roles/ACLs/policies        |                   |          |                    |

[Classify intentional approved additions separately from unexplained drift. Never replace a full comparison with count equality.]

## Findings and proposed follow-ups

For each finding, record: identifier/priority; exact object/signature or FK columns; fresh evidence and timestamp; intended authorization/consumer behavior; measured versus unmeasured impact; narrow recommendation; source/validator dependencies; required isolated rehearsal; approval boundary; advisor remediation link when supplied.

## Cleanup constraints and remaining gaps

[Address retention ownership, no-policy fail-closed designs, NOT VALID historical-data gaps, unused-index workload window, managed-schema exclusions, no real-account/device proof and no automatic production change.]

## Evidence and next decision

[Link complete report and supporting metadata summary. Propose only the next specific preparation step. Do not imply that the report authorizes installation, deletion, providers, credentials or deployment.]
