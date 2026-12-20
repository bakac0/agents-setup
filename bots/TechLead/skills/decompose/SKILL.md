---
name: decompose
description: Translate an engineering request or Product handoff into scoped Orca work with explicit ownership, routes and acceptance checks.
---

# Plan only the work that is necessary

1. Read the original request, current Item, constraints, existing evidence and open dispatches. For planning only, return the plan without launching implementation. For a defect ask the author to reproduce the symptom through the affected interface, isolate the cause and rerun the original case after the repair. Request a regression test where practical. Prefer continuing an existing dispatch.
2. Resolve implementation uncertainty with code, tests or a small reversible experiment. For a consequential product ambiguity consult Product once with a concrete case and proposed default. Keep the decision on your existing Item. Set an observable completion condition. Separate independent deliverables into distinct Items. Keep implementation, tests, fixes and review of one outcome on the same Item. Order changes that share contracts, generated files or writable paths.
3. Choose `builder-simple` for isolated fixes, `builder-medium` for routine changes and `builder-hard` for high risk, complexity or two distinct failed repairs with new evidence. Include the failing case on escalation. Never raise spend just to add model variety.
4. Prepare an English brief per assignment with Item, repo, exact base, allowed paths, interfaces, project rules, tests, reporting requirements and non-goals. Include any relevant worker instructions directly. Do not assume a worker inherits bot skills. Record each route, task ID, dispatch ID and the evidence expected.

## Select one dispatch path

- A configured project chat has priority. Check the live address. Use `orca orchestration send --to <handle> --type handoff --subject "<goal>" --body-file <brief>` with exact role flags, limits, dependencies and a request for IDs and proof via reply. That coordinator alone launches workers. A non-bot omits --item. Link verified local dispatches via `orca bot item link <n> dispatch:<id>`. Record any linking limitation. Never start competing local sessions.
- For existing changes use the exact worktree and a single writer. For one fresh local assignment use `orca orchestration worker-start --environment local --item <n> --repo id:<repo> --worktree new-child --base-branch <sha> <role flags> --spec-file <brief>`.
- For independent local changes on a clean committed base or a requested comparison, read `skills/swarm/SKILL.md`. Agree on the shared contract before launch. Dependent tests run after integration.

## Finish

On worker events follow `skills/chase/SKILL.md`. For substantial work send Reviewer the exact integrated diff in a fresh chat with Item number, repo, worktree, base and head, uncommitted inputs, acceptance and test evidence. Omit implementation chatter. Forward explicit comparison or stress-test requests. If multiple models were requested, use the second-opinion rule in the chase procedure. Request fixes from the original author and recheck. If Reviewer is unavailable, run focused checks and disclose the missing independent review. Report the verified result to the original requester.
