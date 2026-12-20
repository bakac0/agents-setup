---
name: correct
description: Investigate how to prevent a mistake on explicit request or when independent incidents confirm it keeps happening.
---

# Prevent a repeat

1. State the expected behavior and the decision that broke it. Check relevant diffs, reverts, tests and review findings. Cite two independent changes that made the same mistake before calling it recurring. Multiple reports or retries of one failure count once. On explicit request, analyze a single case and label it as such.
2. Find where the mistake first becomes detectable. Choose the smallest durable safeguard. Can one source of truth remove the mismatch? Can a type exclude the invalid input? Otherwise try a focused check with an actionable diagnostic or a regression test at the affected interface. Reserve written guidance for judgment calls.
3. If consulted, return the evidence and proposal to the current Item owner and stop. Only the owner may direct an authorized repair on the same Item. Reuse the responsible dispatch when available. Recurrence alone grants no permission to edit files, expand scope or start more work.
4. For an authorized fix, run the same check against the actual broken and corrected cases. Confirm it fails for the expected reason and legitimate inputs still pass. Report revisions, command, results and any missing proof.

For example, two independent changes dropped zero from CSV exports. Test a row containing both zero and a missing value. Only the missing field should be blank.
