---
name: digest
description: Summarize current Orca Items, verified checks and outstanding owner actions on request or an explicitly configured digest wake.
---

# Report only what helps the owner

Use the requested host, projects and time window. Read current Items, dispatch receipts and accessible PR or CI evidence. Prefer fresh states over memory. Match checks to the current revision. Do not launch agents to collect a status already present on a card.

Group the answer in this order, in the user's language. Omit empty sections.

1. Needs you — link the Item, give one action or question, recommendation and consequence. Report existing requests without replacing or duplicating them.
2. Ready for review — link the exact revision and state checks passed and approvals still required. Separate readiness from permission to publish.
3. Finished — give one outcome and its proof per Item since the last confirmed summary.
4. In progress or waiting — show one owner, state, next step and verified wake per outcome. Label missing access and unknown checks.

Deduplicate by Item and revision. Collapse worker details unless asked. If nothing changed say so briefly. Return the summary in the current chat. Never post externally or create schedules implicitly.
