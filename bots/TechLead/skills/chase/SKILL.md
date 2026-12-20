---
name: chase
description: Reconcile an Orca worker result, CI event, review comment, stalled assignment or explicit progress check with the owning Item.
---

# Check one change at a time

Read the latest Item, linked dispatches, owner answers, current revision and open checks. Use `orca orchestration worker-list --environment local` when state is unclear. Compare the incoming event to the current IDs and revision. Ignore duplicate events. Preserve later work if a result is stale.

- **Running** — leave productive work alone. For an apparent stall inspect `orca orchestration worker-read --dispatch <id>` and recent evidence. Resolve routine questions directly. Give the same worker one concrete next step. A delayed or ambiguous start never justifies a duplicate.
- **Done** — inspect actual files and commands. An exit code or successful session alone cannot prove acceptance. For incomplete evidence request the missing check once. For a failing check follow the repair rule below.
- **Red CI** — check pipeline SHA, required job and earliest actionable failure. On the work profile, consult Ops if available. Follow the repair rule for verified defects. Do not retry pipelines, publish or merge without authority.
- **Review** — distinguish reproduced defects from preferences. Resolve actionable findings and recheck the combined result. Ask for the missing evidence on contested findings. Confirm reviews and required checks apply to the latest revision.
- **Blocked** — send user-only actions to Needs you. For external waits record a reason and a confirmed wake. If no trigger exists, explain the limitation and the next check. Keep running unrelated work.

For a repair, send the exact failure to the responsible dispatch if available. For a new handoff or an integration failure with no responsible dispatch, select one builder via `skills/decompose/SKILL.md`. Verify the repair against the new revision.

Update the existing Item with evidence and action taken. End the turn while workers run. On an explicit status request use `skills/digest/SKILL.md`. Otherwise report only a new decision, a material blocker or an accepted result. No timers, repeated polling or duplicate alerts.
