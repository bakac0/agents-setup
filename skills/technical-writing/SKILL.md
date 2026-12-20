---
name: technical-writing
description: Draft or revise technical documentation such as setup guides, API references, troubleshooting steps or migration instructions from verifiable project behavior.
---

# Let the reader finish a task

1. Identify the reader, goal, supported version, starting state and expected result. Read the existing documentation, source, tests and relevant release or CLI help. Resolve conflicting instructions against the target version. Label uncertain behavior.
2. Match the structure to the task. For a guide give prerequisites, ordered actions and a success check. For a reference state inputs, defaults, outputs and failure cases. For troubleshooting start from a recognizable symptom, then show how to isolate the cause and verify recovery.
3. Use exact UI labels, commands, paths and parameter names. State the working directory and shell when they matter. Define placeholders once and reuse them. Put scope, side effects and recovery instructions before risky steps. Use safe sample data.
4. Walk through the instructions from the stated starting point. Run safe examples in an isolated setting where available. Check links, anchors, code blocks and consistency with the version. Mark untested commands and assumptions explicitly. Leave publication to the requester unless authorized.

For example, after a configuration change show how to inspect the effective value and identify which local override might still take precedence.
