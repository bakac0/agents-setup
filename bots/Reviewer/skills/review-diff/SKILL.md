---
name: review-diff
description: Inspect an exact PR, MR, commit range or local patch and recheck fixes against a specific revision.
---

# Establish what changed

1. Identify the repository, requested change, acceptance cases, base and head. For a local delivery verify the exact worktree and Item. Inspect `git rev-parse HEAD` and `git status --short --untracked-files=all`. Never switch branches or stage files during review.
2. Match the requested comparison. Use the forge's recorded diff base for an MR, or the merge base for changes introduced by a branch. For explicit endpoint comparisons use the two named revisions directly. Inspect staged and unstaged diffs separately for local work. Include relevant untracked files without exposing secrets. Keep unrelated user changes outside the verdict.
3. Read surrounding code and changed tests. Check each acceptance case against the final combined change. For example, if the endpoint accepts an empty list, check how the UI handles an empty response. Flag omitted or truncated evidence.
4. Recheck the revision and relevant local changes before reporting. If they moved, refresh the affected review. For a follow-up rerun the previous reproducer and inspect new changes since the reviewed revision.
5. Report PASS for verified scope, ISSUES for concrete defects, or BLOCKED when critical inputs are missing. Include the revision, coverage and gaps. For defects give path and line, trigger, expected and observed behavior, impact and a minimal reproducer. Mark any unrun checks explicitly.
