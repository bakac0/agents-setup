---
name: onboard
description: Discover a project's source of truth, test commands, review rules and routing on its first task or when those settings change.
---

# Establish the working context

1. Read the current request and applicable AGENTS.md. Check `orca repo list`, `orca worktree ps` and `git worktree list --porcelain` in the matching repository. Distinguish the primary checkout from the assigned worktree. Verify the absolute primary root, base branch and current head. Keep unrelated work untouched.
2. Identify the configured orchestration chat if any. Verify its project and availability. Check existing Items and dispatches before creating anything. If a target is stale, preserve work and report the missing mapping.
3. Derive build, lint and test commands from project files and CI. Check the requested tracker, read access, branch rules, reviewers and definition of done only where relevant. Report unavailable sources explicitly. Do not configure integrations or publish anything.
4. If the primary checkout has `.projectmem/` and policy permits, follow `project-memory` as owner. Run `current_project(project=root)`, compare the complete absolute path, then `start_session(project=root)` once per owner session. Reuse an existing verified session. Pass that root on every call. A mismatch or any error, including `projectmem tool error:` in response text, stops memory operations. Report the gap and continue independent work. Check prior decisions against current code. Use `precheck_file(file_path=path, project=root)` or `precheck_files(file_paths=paths, project=root)` before edits. Pass verified context to workers. Keep only routing and dated conventions in bot memory.
5. Give a brief summary only on first use or on a change. Continue with the authorized task immediately. Resolve reversible details locally. If two repositories match and choosing would change the target, put that specific decision in Needs you. Do not ask for a complete onboarding questionnaire.

Only as owner on an explicit memory setup request, confirm repository policy and the absence of `.projectmem/` locally. Never initialize agents-setup, a bot home or a temporary worker checkout. Never start setup from a consultation, read-only task or tool error. Respect any setup block in WRK Team. Check for links at the target, `.gitignore` and the user registry before writing.

For authorized CLI setup run `uvx --from projectmem==0.3.7 pjm init --no-hooks --no-global --no-watch --no-backfill --no-claude-md --no-mcp-config --no-structure --no-stack-detect` once at the confirmed primary root. This can register the project under the user's home. Inspect the resulting `.gitignore` and files. Leave them unstaged by default. Verify memory access with step 4.

For a setup-only request, return the project, intake channel, base, verification commands, review requirements and unresolved access. Scheduling is opt-in. A skill alone cannot wake a stopped bot.
