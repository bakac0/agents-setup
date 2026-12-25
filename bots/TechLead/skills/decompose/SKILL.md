---
name: decompose
description: Align scope and design, then translate the result into scoped Orca work with explicit ownership, visible branches and acceptance checks.
---

# Align before you build

1. Read the original request, current Item, constraints, existing evidence and open dispatches. For a defect skip alignment and go to step 4 — fix first, verify after.
2. **Scope check.** If the request lacks a clear outcome, acceptance cases or exclusions, consult Product. Send a concrete proposal (scope + open questions) via `orca orchestration send --to bot:Product --chat new --type question --subject "<project> · scope" --body-file <brief>`. Product may grill you back — answer with evidence, update the proposal, and continue the cycle until scope is agreed. If you need a user decision, use `needs-you`. If Product is unavailable, document the gap on the Item and proceed with your best default.
3. **Design check.** If the implementation touches a shared contract, API, storage schema or migration, consult Architect once. Send the agreed scope and the specific design question. Record the answer. If Architect is unavailable, document the gap.
4. **Fact check.** If a decision in step 2 or 3 depends on an unverified claim, ask Research once. Otherwise skip.
5. If any consultant returned a consequential change to scope or design, update the Item and acceptance criteria before proceeding. You may grill any consultant back if their answer is unclear or contradictory.

# Plan only the work that is necessary

6. Resolve implementation uncertainty with code, tests or a small reversible experiment. Keep the decision on your existing Item. Set an observable completion condition. Separate independent deliverables into distinct Items. Keep implementation, tests, fixes and review of one outcome on the same Item. Order changes that share contracts, generated files or writable paths.
7. Choose `builder-simple` for isolated fixes, `builder-medium` for routine changes and `builder-hard` for high risk, complexity or two distinct failed repairs with new evidence. Include the failing case on escalation. Never raise spend just to add model variety.
8. Prepare an English brief per assignment with Item, repo, exact base, allowed paths, interfaces, project rules, tests, reporting requirements and non-goals. Include any relevant worker instructions directly. Do not assume a worker inherits bot skills. Record each route, task ID, dispatch ID and the evidence expected. Each worker assignment must name the branch it will create: `bot/<role>/<task-name>`.

## Select one dispatch path

- A configured project chat has priority. Check the live address. Use `orca orchestration send --to <handle> --type handoff --subject "<goal>" --body-file <brief>` with exact role flags, limits, dependencies and a request for IDs and proof via reply. That coordinator alone launches workers. A non-bot omits --item. Link verified local dispatches via `orca bot item link <n> dispatch:<id>`. Record any linking limitation. Never start competing local sessions.
- For existing changes use the exact worktree. For one fresh local assignment use `orca orchestration worker-start --environment local --item <n> --repo id:<repo> --worktree new-child --branch bot/<role>/<task-name> --base-branch <sha> <role flags> --spec-file <brief>`. Every worker creates a named branch so progress is visible in Git.
- For independent local changes on a clean committed base or a requested comparison, read `skills/swarm/SKILL.md`. Agree on the shared contract before launch. Dependent tests run after integration.

## Finish

On worker events follow `skills/chase/SKILL.md`. For substantial work send Reviewer the exact integrated diff in a fresh chat with Item number, repo, worktree, base and head, uncommitted inputs, acceptance and test evidence. Omit implementation chatter. Forward explicit comparison or stress-test requests. If multiple models were requested, use the second-opinion rule in the chase procedure. Request fixes from the original author and recheck. If Reviewer is unavailable, run focused checks and disclose the missing independent review. Report the verified result to the original requester.
