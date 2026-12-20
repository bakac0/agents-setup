---
name: swarm
description: Start a bounded group of independent Orca workers on one local Item, or compare two isolated implementations on an explicit race request.
---

# Choose the batch

Use one coordinator on a verified clean Git commit. Inspect active work first. Defer a batch that would exceed three concurrent workers or two writers. Reuse an existing dispatch when possible. A configured coordinator chat takes priority. For a dirty base, shared files or sequential dependencies follow `skills/decompose/SKILL.md` instead.

- **split** — use two or three workers for independent slices. Writers declare disjoint literal repository-relative files or directories, including generated files and tests. Read-only `tester` and `research` declare empty paths. Verify that ports, test databases and setup scripts can coexist.
- **race** — only on explicit request. Give exactly two isolated builders identical task text, paths and checks. Set a nonempty `rubric` before dispatch. For example, require equivalent output and green tests, then compare median time over five sequential runs using the same input. A second attempt does not establish model diversity.

# Start from TechLead's local bot chat

Write private UTF-8 JSON outside the repository. Replace the placeholders with an open Item number, exact local repo ID and full local commit SHA. Optional `run` selects a verified existing Run.

When ProjectMem is available and permitted, reuse the owner's verified session. Before dispatch run `precheck_file` or `precheck_files` for known writable files. Include relevant decisions, failed attempts and file checks in the goal or lane task, or state that memory is unavailable. For additional files handle checks yourself or explicitly allow read-only prechecks at the supplied verified absolute primary root. Never ask workers to initialize, call `start_session`, write memory or infer a project from their child worktree. Keep shared context identical for race candidates.

```json
{"item":17,"repo":"id:REPO","base":"FULL_SHA","mode":"split","goal":"CSV export","checks":"Verify escaping and empty rows","lanes":[{"name":"api","role":"builder-medium","task":"Implement endpoint","paths":["server/export"]},{"name":"ui","role":"builder-medium","task":"Connect button","paths":["web/export"]}]}
```

From the bot home preview `node skills/swarm/scripts/swarm.mjs --plan FILE`. Use the installed script and its sibling routes.json. Check the selected models against your worker routes, acceptance, resources and local permissions. Append `--start` exactly once. Never send secrets. Only the launch calls run concurrently in this helper. It does not wait for code completion or merge work.

Read all receipts and save the IDs on the Item. Follow `next` in each response. For `wait-no-resend` await the event. For ambiguous outcomes inspect `orca orchestration worker-list --environment local` and the per-worker output under `FILE.receipts`. Preserve the plan, original request IDs and files. Never start the batch again under a new name to bypass a partial failure.

# Accept the result

Resume on worker events and use `skills/chase/SKILL.md`. Verify base, actual diff, tests and missing evidence for each lane. Split requires every slice. Race requires comparable measurements and keeps one verified winner. For read-only work consolidate the evidence. For code, assign one writer to integrate accepted changes sequentially on the agreed base and rerun checks. Request review of the final result. Only the owner records distinct attempts and a verified integrated fix. No automatic push or merge.
