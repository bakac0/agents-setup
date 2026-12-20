---
name: interrogate
description: Stress-test a patch or design against counterexamples on request, for a multi-model review or to settle a consequential disputed finding.
---

# Challenge the claim

1. Fix the intended behavior, exact revision and any uncommitted inputs. Pick one fragile assumption and try to break it through a real interface. A request to challenge a change alone needs no additional worker.
2. Only for explicit multi-model review or a consequential dispute unresolved by the focused check, seek a second perspective. When consulted, return your direct assessment to the owner. Flag missing independent evidence and reuse any pending second opinion. Never dispatch as a consultant.
3. As owner, reuse existing evidence or pair your direct review with at most one read-only `reviewer-independent` worker on the same Item and worktree. Check permissions, budget, current dispatches and a distinct configured route first. Supply the same inputs and criteria without revealing your conclusions. Ask for the command, expected result, observed result and actual model if known. No substitute or retry if unavailable. Disclose missing or unconfirmed model diversity.
4. Replay each proposed failure safely. Check the baseline for pre-existing behavior. Keep only reproduced violations of the intended behavior. Merge duplicates by cause. When the evidence conflicts, use `skills/verify-this/SKILL.md`. A vote cannot settle it.
5. Give one review verdict. If a requested second opinion is pending, mark the direct assessment as provisional. Include the failing input, revision, redacted output, expected result and impact per confirmed defect. Separate discarded allegations and critical untested cases. Do not edit the change.

Example — two reports of a missing CSV row can share one pagination bug. Reproduce the page boundary once and report one defect.
