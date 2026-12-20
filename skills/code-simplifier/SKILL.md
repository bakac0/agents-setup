---
name: code-simplifier
description: Simplify an explicitly selected implementation or recent diff for readability and maintenance while preserving observable behavior.
---

# Make the next change easier

1. Bound the work to the requested files or current change. Read nearby conventions and callers. Identify a specific source of confusion, such as a flag with two meanings, repeated validation or a deeply nested success path. For a review request return suggestions only.
2. Establish observable behavior with focused tests or a small before-and-after fixture. Include error handling, side effects, ordering and public types where relevant. Flag an apparent bug separately. A cleanup alone gives no authority to alter behavior.
3. Make the smallest helpful edit. Name a hidden invariant, flatten one branch with an early return, or share logic whose cases change together. Preserve meaningful distinctions and diagnostics. Avoid unrelated formatting, new dependencies and abstractions that only reduce line count.
4. Inspect the final diff and rerun the same checks, including the boundary case. Remove unnecessary edits. Report what became easier to follow, evidence of equivalence and any unverified behavior.

For example, before replacing a null check with a shorter fallback, try zero, an empty string and a missing value. Keep the explicit check if the replacement collapses different outcomes.
