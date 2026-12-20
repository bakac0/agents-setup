---
name: onboard
description: Discover a project's source of truth, test commands, review rules and routing on its first task or when those settings change.
---

# Establish the working context

1. Read the current request, project-specific memory and applicable AGENTS.md. Check `orca repo list` and `orca worktree ps`. Match the exact local repo, existing worktree, base branch and current head. Keep unrelated work untouched.
2. Identify the configured orchestration chat if any. Verify its project and availability. Check existing Items and dispatches before creating anything. If a target is stale, preserve work and report the missing mapping.
3. Derive build, lint and test commands from project files and CI. Check the requested tracker, read access, branch rules, reviewers and definition of done only where relevant. Report unavailable sources explicitly. Do not configure integrations or publish anything.
4. Save stable facts in the bot's own memory under the project and host. Record evidence and date for conventions. Keep work and personal data separate. Never save credentials, temporary SHAs or chat transcripts as standing rules.
5. Give a brief summary only on first use or on a change. Continue with the authorized task immediately. Resolve reversible details locally. If two repositories match and choosing would change the target, put that specific decision in Needs you. Do not ask for a complete onboarding questionnaire.

For a setup-only request, return the project, intake channel, base, verification commands, review requirements and unresolved access. Scheduling is opt-in. A skill alone cannot wake a stopped bot.
