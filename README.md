# Orca team for home and work

Talk to **TechLead** about delivery or **Product** about scope. A small fix gets one worker. Independent parts can run concurrently in isolated Orca worktrees. For a comparison you can ask for two competing solutions. One owner collects the evidence, arranges review and replies in the original conversation. Open **Needs you** for actions only you can take.

[Setup in Russian](docs/orca.md) · [Parallel work and pstack comparison](docs/swarm.md) · [Optional MCP and skills](docs/tools.md)

| Profile | Bots | Worker routing |
|---|---|---|
| [Home](profiles/home.json) | TechLead, Product, Research, Reviewer, Architect | Codex subscription with separate model and reasoning effort |
| [Work](profiles/work.json) | Same five plus Ops | Pi with LiteLLM. DeepSeek by default, Qwen for harder work and Kimi for review |

## Start small

Use Node 22.20+ or 24, Git, Orca Desktop with its CLI, and the signed-in client on that host. No npm dependencies, required third-party plugin, native subagents or external scheduler. Model availability and billing depend on the local setup.

1. Choose one profile on this machine. Check `node bin/orca.mjs preview --profile home`. At work use `work` and configure the provider first. Export a portable kit with `node bin/orca.mjs build --profile work --out work-kit`.
2. In Orca create a local bot named `TechLead` using the suggested agent and model. Leave its purpose blank. Create the remaining bots by exact name when needed. Set **Nested worker depth** to 1 in Orchestration settings. Limit native delegation separately in your client.
3. Preview `node bin/orca.mjs sync --profile home --bot TechLead`. Repeat with `--apply`. Once all bots exist replace `--bot TechLead` with `--all`. Sync updates SOUL.md with backups. It does not create accounts, install dependencies, change models or run agents.
4. Start a new chat. Use `node bin/orca.mjs inbox` for a local read-only list of personal decisions. Check `node bin/swarm.mjs --profile home --plan docs/swarm.example.json` for an offline preview of three assignments. TechLead handles actual launches inside Orca.

The previous OpenCode installer and global dispatcher have been retired. Check [migration](docs/orca.md) before reusing a managed Codex installation. Existing agents, MCP registrations and skill folders on disk are preserved. Optional setup is selective via `node bin/tools.mjs --help`.

## Verify

Run `npm test` and `npm run lint`. The suite uses temporary files and simulated clients. Live provider access, costs, client permissions and end-to-end wake behavior must be checked on the actual machines. Instructions express expected behavior. Enforce access and spending limits in the clients and gateway.
