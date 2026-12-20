---
name: prd-to-issues
description: Use when asked to turn agreed requirements into issue drafts, reconcile a backlog or create explicitly authorized tracker entries.
---

# Build a reviewable backlog

1. Identify the project and source requirements. Check linked and open issues for equivalent outcomes, including partial work. If the tracker is unavailable, mark duplicate checking as pending.
2. Group requirements into the fewest independently testable outcomes. Keep code, tests and integration for a single outcome together. Record genuine prerequisite contracts and identify what can proceed in parallel.
3. Draft each entry with a short title, user-visible result, exclusions, acceptance IDs, verification steps, dependencies and links. Reuse an existing entry when it already covers the outcome. Map every required ID to a draft or an existing issue.
4. Return drafts in the user's language by default. Write to a tracker only within explicit authorization for that target and scope. Check immediately before writing, verify returned IDs and links, and reconcile uncertain writes before retrying. Report partial success.

For example, CSV export and scheduled delivery may ship separately. The button and endpoint for that same export can be separate worker assignments under one issue. Keep one Orca Item for the requested outcome. Leave worker assignment to TechLead.
