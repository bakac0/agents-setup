# agents-setup repository instructions

The shared engineering instructions are maintained in `myagents/global.md` and deployed separately. This file contains only policy local to the agents-setup checkout.

## Artifacts

This checkout keeps no agent-maintained project memory layer.
Do not create `.projectmem/`, do not migrate existing work into it, and do not
invent artifact directories. Durable project documentation belongs in the
project's own `docs/`; temporary scratch files stay outside version control.
