---
name: code-review
description: Assess behavior across modules, callers and persisted state for feature reviews, migrations, regressions or a named component audit.
---

# Trace the behavior

1. Anchor the review to a named component and revision or the exact patch already inspected. Derive a few observable invariants from the request, interface contracts and tests. Identify who calls the code and who consumes its results.
2. Trace one normal case and the most consequential failure across boundaries. Follow input validation, permissions, state changes and error propagation where relevant. Check compatibility when old and new clients or stored records can coexist.
3. For a risky change outside the immediate diff, identify the most exposed downstream caller. State the assumption that keeps it safe. Try to disprove that assumption under the same conditions on the baseline and the candidate. Mark missing comparisons as unverified. For a retried operation, consider a timeout after the first write but before acknowledgement. Check whether retrying can duplicate the effect and whether a test would catch it. Use focused, non-mutating checks and record what actually ran.
4. Group findings by root cause. Prioritize user-visible breakage, lost data and incorrect decisions. Distinguish newly introduced defects from existing issues. Separate missing coverage from proven failures and discard unsupported style objections.
5. Return one PASS, ISSUES or BLOCKED verdict with revision, affected workflows, evidence and residual uncertainty. For each finding include severity, file and line, a concrete trigger, impact and a regression check. Explain what prevents verification when blocked.
