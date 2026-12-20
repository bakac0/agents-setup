---
name: pr
description: Prepare a pull or merge request draft, check publication readiness, or open or update a PR or MR on a specified forge with explicit authorization.
---

# Prepare one reviewable change

1. Identify the forge, source and target repositories, branches and exact SHAs. Read the contribution rules and template. Inspect the merge-base diff, commits, local changes and untracked paths. Flag unrelated work, sensitive content and any intended changes absent from the head. Search for an existing PR or MR by source and target, including forks.
2. Match acceptance cases, reviewer findings and CI to the candidate revision. Distinguish tests on a dirty worktree from checks on the pushed SHA. Name missing checks and blockers. For unresolved findings or failed jobs follow `skills/chase/SKILL.md`. Never claim approval from a passing build.
3. Draft the title and body in the project's format. Include the user impact, reason, approach, linked issues, exact verification results, gaps and relevant rollout or rollback steps. Use closing keywords only when intended. Return the draft in chat by default. A consultation ends with a reply to the owner.
4. As owner act only within the requested permissions for committing, pushing, opening, updating or merging. Recheck the target, head and existing requests immediately before writing. Use the approved forge connection. Avoid force pushes, duplicate requests and changes to other authors' text. On an uncertain response inspect remote state before retrying.
5. Verify the returned URL, base, head SHA and draft status. Link the result to the same Item. Report pending checks and approvals separately. A published request alone cannot establish that the delivery passed.
