**Author:** Grok.

# Targeted edge-case results — Phase 0/1

The four original audit edge cases were replayed before and after the approved source changes in copied source snapshots, with credential-like environment variables removed. No production provider, account or database was contacted.

| Edge case                                                             | Baseline                            | After Phase 0/1                                                | Interpretation                                                                                                                           |
| --------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Saved view loaded while source readiness is pending/fails             | Original bug reproduced             | Original bug still reproduced with successful stubbed data API | Phase 2 SV-01 presentation/wiring remains open; the Phase 0 backend contract now separately rejects unready real source reads.           |
| Saved query containing surrounding whitespace hides its returned rows | Original bug reproduced             | Original bug still reproduced                                  | Phase 2 SV-02 remains open.                                                                                                              |
| Audit export loses `.123789Z` as-of precision                         | Response/predicate became `.123Z`   | Response/predicate retain `.123789Z`                           | Phase 1 AUD-SES-01 targeted regression passes. Real multi-chunk PostgreSQL verification is recorded separately after the combined drill. |
| Ctrl/Cmd-K focus escapes a compact navigation drawer                  | Focus assertion failed, proving bug | Same assertion intentionally still fails                       | Phase 3 NAV-01 remains open. This is a synthetic DOM assertion, not production browser/assistive-technology proof.                       |

The saved-view group uses two passing _bug-reproduction_ assertions. The navigation test is an expected failing assertion. These results are not falsely counted as a clean regression suite or as fixes to the deferred phases. The audited original files are unchanged. The after-run audit stub recognizes the new SQL timestamp projection and its assertion expects canonical six-digit precision.

Repro runner: `scripts/run-phase01-edge-cases.py --stage before|after --output <private-output-directory>`. It refuses to overwrite an existing snapshot and relies on the pinned retained audit files available in this task. Independent permanent Phase 1 unit and PostgreSQL drills live in the repository and do not depend on those private audit paths.
