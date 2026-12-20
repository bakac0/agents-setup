---
name: project-memory
description: Use ProjectMem for an initialized repository at session start, before file changes, when checking prior attempts or when recording verified project outcomes.
---

# Keep history in the right checkout

Follow repository policy first. Identify the primary checkout from the project mapping and `git worktree list --porcelain`. Match the repository, resolve its absolute path as `root` and check for a local `.projectmem/` directory. Skip prohibited, ambiguous or uninitialized projects and linked memory directories. Never initialize memory in agents-setup, a bot home or a worker checkout. Setup requires a separate authorized request.

## Read before editing

1. As the task owner call `current_project(project=root)` first. Compare the returned **full path** to the verified root. A server may be pinned elsewhere. Treat any mismatch, tool failure or literal `projectmem tool error:` in response text as a failure even when transport succeeded. Stop memory operations, report the gap and continue independent work under repository policy. Never retry without the explicit root or switch the active project.
2. On a match call `start_session(project=root)` once per owner session for this project. Reuse its rules, summary and plan. Check relevant history against the current revision. Narrow a question with `search_events(query=term, project=root)` or `get_issue(issue_id=id, project=root)`. Skip cross-project lookups.
3. Before proposing or editing files use `precheck_file(file_path=path, project=root)` or `precheck_files(file_paths=paths, project=root)` with repository-relative file names. Cover new paths as scope changes. Check whether a previous failure still applies before repeating an approach. A clean report grants no write permission.
4. Give workers and consulted peers only relevant constraints, decisions, failed attempts and file checks. They use that evidence and leave memory unchanged. For a missing check, ask the owner or, if explicitly allowed, verify the supplied primary root with `current_project(project=root)` and run only a read-only precheck there. Never infer the project from a child worktree.

## Record confirmed results

Only the current task owner may write during authorized delivery. Recheck the target before writing, serialize updates and pass `project=root` every time. Use the same ProjectMem issue ID through a repair, distinct from any tracker or Orca Item number.

- Reuse a matching open issue or call `log_issue(summary=symptom, location=path, project=root)` for a confirmed bug before repair. Keep the returned ID.
- After each distinct attempt call `record_attempt(summary=result, outcome="failed", issue_id=id, location=path, project=root)`, selecting `failed`, `partial` or `worked` from evidence. Close with `record_fix(summary=fix, issue_id=id, location=path, project=root)` only after verifying the original case on the integrated revision.
- Use `add_decision(summary=choice, location=path, project=root)` for an accepted choice and why it matters. Pass `supersedes` only with a verified prior decision event ID. Reserve `add_note(summary=fact, location=path, project=root)` for durable local facts. Avoid cross-project promotion prefixes such as `gotcha:`, `lesson:` and `warning:`.

Check each receipt's target name and returned IDs. On ambiguity stop writes and reconcile against verified history before retrying. Pass outstanding IDs to the next owner on transfer. Never edit generated memory files directly or save secrets, personal data or raw transcripts.
