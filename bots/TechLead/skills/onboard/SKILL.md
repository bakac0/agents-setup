---
name: onboard
description: Discover a project's source of truth, test commands, review rules and routing on its first task or when those settings change.
---

# Establish the working context

1. Read the current request, project-specific memory and applicable AGENTS.md. Check `orca repo list` and `orca worktree ps`. Match the exact local repo, existing worktree, base branch and current head. Keep unrelated work untouched.
2. Identify the configured orchestration chat if any. Verify its project and availability. Check existing Items and dispatches before creating anything. If a target is stale, preserve work and report the missing mapping.
3. Derive build, lint and test commands from project files and CI. Check the requested tracker, read access, branch rules, reviewers and definition of done only where relevant. Report unavailable sources explicitly. Do not configure integrations or publish anything.
4. For an initialized project, confirm ProjectMem resolves the primary checkout before reading its summary. Check relevant prior attempts and decisions against today's code. Save only routing and dated conventions in the bot's own memory. Keep project history in the project. Never save credentials, temporary SHAs or chat transcripts as standing rules.
5. Give a brief summary only on first use or on a change. Continue with the authorized task immediately. Resolve reversible details locally. If two repositories match and choosing would change the target, put that specific decision in Needs you. Do not ask for a complete onboarding questionnaire.

When setting up a new project with permission to initialize its memory, check repository policy first. Run `uvx --from projectmem==0.3.7 pjm init --no-hooks --no-global --no-watch --no-backfill --no-claude-md --no-mcp-config --no-structure` once at the confirmed primary root if absent. Inspect the resulting .gitignore and files. Do not stage them by default. Never initialize agents-setup, a bot home or a temporary worker checkout. Never start setup as part of a consultation or a read-only task.

For a setup-only request, return the project, intake channel, base, verification commands, review requirements and unresolved access. Scheduling is opt-in. A skill alone cannot wake a stopped bot.
