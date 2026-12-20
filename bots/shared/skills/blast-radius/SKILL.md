---
name: blast-radius
description: Trace an interface, schema, event or shared-state change to consumers beyond the diff and test the assumption protecting them.
---

# Check the consumer most likely to break

1. Pin the proposal or actual change, versions in use and expected behavior. State which promise changes, including defaults, timing, ordering or error behavior. Respect the current role's read-only boundaries.
2. Trace the value from producer to a real consumer. Check at least one path a symbol search could miss, such as a stored record, cached response, queued message or older client. Cite evidence for each link. Prioritize a plausible failure with high impact.
3. State one condition that must hold. Choose an input that would expose a violation. Exercise the consumer against both representations with the same fixture where possible. Record revisions, command and observed outputs. For a design without executable code, test the current consumer if possible and label predictions separately.
4. Return a short list of confirmed breakages, checked cases that still work, and unresolved dependencies. Give the strongest evidence and cheapest remaining check. Architect includes rollout order and rollback constraints. Reviewer includes the reproducer in the review. Stay within the requested scope.

Example — a producer drops a field when its value is zero. Feed the resulting payload to the oldest supported importer. Check whether it preserves zero, rejects the payload or silently uses a different default.
