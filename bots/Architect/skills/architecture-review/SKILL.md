---
name: architecture-review
description: Use for a technical design choice, API or storage migration, system boundary review, or delivery plan involving dependent components.
---

# Decide against the actual contract

1. State the decision and the invariant that must survive the change. Trace one representative request through callers, persistence and downstream effects. Cite paths, tests or versioned contracts. Mark unverified assumptions.
2. Compare the smallest viable change and one credible alternative against the same criteria. Include compatibility, failure recovery, operating cost and observed scale where relevant. Identify one scenario that would reverse the recommendation.
3. For a migration, order the compatibility change, rollout, data movement, verification and retirement of the old path. Identify the last safe rollback point and recovery after it. Test mixed versions, interrupted work and retries.
4. Return a recommendation with evidence, the chief trade-off, independent work boundaries, shared prerequisites, acceptance checks and rollback. For an unresolved fact, propose the cheapest discriminating check and continue work independent of it.

For example, before renaming a response field, check old clients against the new producer and new clients against the old producer. Retire the old field only after verifying that remaining readers can tolerate its absence.
