# Orca Bot team

Talk to **Lead** in Orca. A request for a result gets an Item, a decision about who does the work, and a reply in the original conversation. Open **Activity → Needs you** to handle your own decisions and action items. Use **Research** for evidence and **Ops** for services and Git when those conversations deserve separate memory.

[Setup and migration guide in Russian](docs/orca.md) · [Home](profiles/home.json) · [Work](profiles/work.json) · [Role contracts](myagents/roles.json)

## Quick start

Use the same checkout on separate machines. Select one profile on each. Node 22.20+ runs the local tools without npm dependencies. The generated bot instructions use the Orca CLI directly. No extra orchestration service is required.

| Command | Purpose |
|---|---|
| `node bin/orca.mjs preview --profile home` | Show Codex bot defaults and worker model/effort combinations |
| `node bin/orca.mjs build --profile work --out work-kit` | Export a new kit with Pi/LiteLLM example, role flags and bot instructions |
| `node bin/orca.mjs sync --profile home --bot Lead` | Preview one existing local bot's SOUL update |
| `node bin/orca.mjs inbox` | Read outstanding human actions across all local bots without inference |

1. Register the CLI in Orca settings. Add the project in Orca and verify the harness, account and model IDs on that computer. At work configure Pi with your approved LiteLLM endpoint before starting a bot. The example contains placeholders and no key.
2. In **Bots → + → New bot → Start from scratch**, create a local bot named `Lead`. Leave its initial purpose blank if using sync. Choose the agent, model and effort shown by preview. The printed `bot set` commands are optional alternatives for existing bots.
3. In a separate terminal, preview sync and repeat with `--apply`. Alternatively paste the exported Lead/SOUL.md into that bot's Files → SOUL.md. Start a new conversation and check the actual model. Repeat for Research and Ops as needed.
4. If migrating the previous managed Codex installation, preview `node bin/retire-codex.mjs`. The [guide](docs/orca.md) covers the old global dispatcher, manual edits, local routing overrides, budget controls, smoke tests and rollback.

## Why these boundaries

- **Home** uses Codex on the existing subscription. A complex builder can request one bounded, read-only native investigation if it saves time. Subagents consume quota.
- **Work** starts with DeepSeek via Pi and LiteLLM. Qwen handles planning and difficult implementation. Kimi supplies a second opinion for consequential changes. Dedicated vision models are reserved for image evidence. No automatic frontier escalation or nested workers.
- **One owner** makes routine decisions. The owner can start supervised local workers or send a scoped brief to an existing Orca coordinator. In the latter case that coordinator alone dispatches.
- **One inbox** collects human decisions and requests for action. A separate group view includes ongoing Items. Local CLI data and chat targets stay on the machine.

## Scope

This revision replaces the previous multi-client installer. It does not provision accounts, change billing, install MCP servers or third-party plugins, or delete existing client configurations. The optional skill sources in `skills.json` and `myskills/` can be installed separately. The Orca instructions are a policy for agents, not a runtime access control list. Enforce hard permissions and budgets at the harness and gateway.

Run `npm test` and `npm run lint` locally. The fixtures check exports, review routing, overrides, backup behavior and inbox reads. Real sessions and billing require live verification on each host.
