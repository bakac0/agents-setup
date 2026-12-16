# Engineering agent stack

A shared engineering environment for OpenCode v2 and Codex. Both clients use the same engineering rules, role sources and skill manifest. The installer generates each client's native configuration.

## Install or update

Run from this checkout. Preview first, then use the same entry point to install or update:

| Work PC | Home PC |
|---|---|
| `node bin/install.mjs --profile work --dry-run` | `node bin/install.mjs --profile home --dry-run` |
| `node bin/install.mjs --profile work` | `node bin/install.mjs --profile home` |
| `node bin/doctor.mjs --profile work` | `node bin/doctor.mjs --profile home` |

Run only the appropriate column on each host. Update the setup checkout through Git; do not sync project memory, sessions or credentials between machines. Bash wrappers accept the same flags: `bash bin/install-all.sh --profile work`.

PowerShell equivalent:

```powershell
& .\bin\install-all.ps1 --profile home --dry-run
& .\bin\install-all.ps1 --profile home
```

Both wrappers call `bin/install.mjs`. The installer detects OpenCode and Codex on PATH and skips configuration for an absent client. If both are absent, it exits without installing anything. For an installed client, use Node.js >=22.20.0, npm and Git. OpenCode requires a stable version >=2.2.5 and <3. POSIX OpenCode tooling and uv bootstrapping require curl. In WSL, use Linux Node.js and npm.

`--dry-run` prints operations without installing or writing configuration; it still checks prerequisites and reads the current environment. `node bin/install.mjs --help` prints the selected step plan without executing checks. Optional flags: `--with-rtk` enables the Codex-only RTK step; `--with-frontend-tools` prints the manual interactive Modern Web Guidance setup command, rather than running its wizard.

The installer deploys policy, generated agents and translator, synchronizes skills, configures MCP servers, and refreshes plugins. Optional Playwright, ast-grep, Plannotator and RTK failures warn and continue; required-step failures stop. Inspect the numbered failure before retrying. Upgrading an existing installation adopts the deployed agent files and removes the four retired agents (`builder-expert`, `reviewer-fast`, `tester`, `repo-scout`), backing up replaced and removed files first. For manual control, run `node bin/deploy-config.mjs --profile <profile> --adopt --prune-legacy`; the standalone command without these flags keeps the strict default and refuses unmanaged collisions. Deployment backups and ownership state are described in [MIGRATION.md](MIGRATION.md).

## What gets installed

| Component | Owner | Repository responsibility |
|---|---|---|
| Ordinary skills | Vercel Skills CLI | Declare intent in `skills.json`; sync and scoped pruning |
| OpenCode plugins | Native OpenCode plugin manager | Normalize registrations and record resolved versions |
| Codex plugins | Codex | Install Ponytail and leave hook trust to the user |
| Python apps | uv | Launch the isolated Serena environment |
| Node CLIs | npm | Install Playwright CLI, optional ast-grep and status-line dependencies |
| System apps | winget / brew | Prefer system packages for optional RTK, with platform fallbacks |
| MCP servers | Client configuration | Register Context7 and Serena in each installed client |
| Local adaptations | This repository | Rules, generated agent sources, translator, wrappers and Doctor |

See [`bin/install.mjs`](bin/install.mjs) for the authoritative ordered steps and [`docs/optional-tools.md`](docs/optional-tools.md) for tool selection. The installer does not install OpenChamber or Codex or initialize Git projects.

## Agents

The roster is defined in [`myagents/roles.json`](myagents/roles.json); deployment renders `myagents/body/` and `myagents/partials/` into `<config>/agents/*.md`.

| Role | Purpose |
|---|---|
| `orchestrator` | Triage, dispatch, coordination and integration |
| `planner` | Technical plans for complex changes |
| `planner-hard` | High-risk, cross-system planning |
| `builder-simple` | Small isolated code, test and documentation changes |
| `builder-medium` | Ordinary multi-file implementation and refactoring |
| `builder-worker` | OpenCode primary entry point for a local worker; reuses the medium Builder mapping |
| `builder-hard` | Long-horizon changes, migrations and complex debugging |
| `reviewer` | Substantive read-only code review and test evidence |
| `reviewer-independent` | Separate-model review and high-risk second opinions |
| `research` | Repository mapping, documentation and primary-source research |
| `analyst` | Cited requirements and decisions from authorized business sources |
| `vision` | Screenshot, diagram and UI analysis |
| `vision-second-opinion` | Independent analysis of ambiguous visual evidence |
| `workflow` | Repeated authorized SaaS operations, read-only by default |
| `git-manager` | Authorized local branches, staging and Conventional Commits |

Model IDs and effort variants live only in [`profiles/*.json`](profiles/). Doctor validates both mappings, compares the selected profile's installed agent model/variant IDs and translator, and reports drift. It does not print every effective runtime assignment. `--with-model` checks only the selected profile's catalog, not successful inference.

Adaptive routing starts with the lightest route justified by risk:
- Simple: isolated Builder work, targeted checks, risk-based review.
- Standard: multi-file Builder work, substantive review and verification.
- Complex changes use evidence, a Planner, implementation and review. Resolve open decisions before dependent edits.
- Architectural: high-risk planning, bounded model debate and an ADR before implementation.
- Bugfix: reproduce, diagnose, add regression coverage, fix and verify at the observed complexity.
- Research/docs/Git: route to the corresponding scoped role; escalate only on evidence.

The Orchestrator is the only dispatcher. `subagent-driven-development` and `implement-spec` are disabled dispatch skills; leaf agents cannot spawn children. Reviewers cannot edit, but permitted shell checks are not a hard read-only sandbox.

The shared workflow is provider-neutral: straightforward answers may use zero children; known fixes use one Builder, with failed checks returned to that owner. Resolve review roles from the local profile. A second reasoning variant is not a second model; opaque gateway aliases leave independence unverified. Local workers use one supervised level, initially at most two nonoverlapping writers. `builder-worker` is OpenCode-only; Codex keeps the existing Builder specialists, and work Codex specialists inherit their session model/provider.

A plan-only request ends with the plan. An implementation request covers routine reversible edits and checks within scope. The Orchestrator uses Plannotator for requested sign-off and outstanding high-risk or material decisions. Independent authorized work can continue while one part waits.

Verification follows risk. A small change can still need integration evidence. Rerun affected checks after the tested inputs change, including uncommitted changes. See [workflow verification](docs/workflow-verification.md) for examples.

## Profiles

`work` uses the configured LiteLLM provider assignments; `home` uses OpenAI assignments and effort variants. Agent bodies and permission presets are shared. Each profile also owns `translator.model`; credentials and model availability remain machine-specific.

Selection precedence: `--profile work|home` > `AGENT_STACK_PROFILE` > `<config>/stack-profile`. Initial installation requires a selection. `<config>` resolves from `OPENCODE_CONFIG_DIR`, otherwise `$XDG_CONFIG_HOME/opencode`, otherwise `~/.config/opencode`. Switching profiles redeploys the translator configuration, backing up changed files rather than preserving old settings in place.

### Home with ChatGPT Pro

Use [OpenCode's ChatGPT sign-in](https://opencode.ai/docs/providers/#chatgpt) via `/connect` → OpenAI → Sign in with ChatGPT. Check `/models` for the IDs and effort variants in [home.json](profiles/home.json) before updating. In Codex, sign in with ChatGPT and check [the CLI model picker](https://learn.chatgpt.com/docs/models) with `/model`. The installer preserves your Codex lead model and login. The profile sets the OpenCode lead and the specialists in both clients.

The home Orchestrator shares its model and high reasoning effort with the hard planner, hard builder and alternate reviewer. Routine planning and implementation use a lighter model. Translation, routine Git work and small fixes keep lighter assignments. The `profile.review` check in Doctor lists the first configured reviewer on a different base model for each Builder. Confirm the actual models in the session, especially when specialists inherit the lead model.

After installing, run `node bin/doctor.mjs --profile home --with-model` for the OpenCode catalog. This checks base IDs only. It cannot confirm your plan, effort support or remaining quota. If a model is unavailable, keep the previous setup or restore it using [MIGRATION.md](MIGRATION.md). Stop affected calls at quota exhaustion. Never switch to API-key billing or another provider without explicit approval.

## Diagnostics

```bash
node bin/doctor.mjs
node bin/doctor.mjs --offline
node bin/doctor.mjs --json
node bin/doctor.mjs --with-model
```

Doctor never writes configuration. Default checks combine local files with free CLI probes; `--offline` skips runtime probes. `--json` writes result objects to stdout and a summary to stderr. `--with-model` adds a model-catalog listing only: **no inference call**. Use `--profile work|home` or `--config-dir DIR` to inspect the intended configuration.

Results: **PASS** = check satisfied, **WARN** = drift or optional setup needs attention, **FAIL** = required input or invariant failed, **SKIP** = unavailable or intentionally omitted. Exit 0 means no FAIL (warnings/skips may remain); exit 1 means FAIL or a CLI error.

Checks include tools, profile coverage, deployed agents/instructions, ownership state, skills, config parsing, plugin registrations, translator files/config, MCP listings and permission invariants. IDs such as `agents.deployed`, `plugins.duplicates`, `translator.config` and `models` identify the failing area. Registration/listing is not proof of live plugin activation or functional MCP requests.

Installer state at `<config>/stack-state.json` records `setupRevision` and `observedVersions.node`, `.opencode`, `.orca` and `.plugins`. Unavailable tool probes are `null`; older state remains readable. These are observations, not pins or proof of runtime activation. Permission checks describe **source policy**, not runtime enforcement.

## Skills

[`skills.json`](skills.json) declares sources, the pinned Vercel CLI, supported clients and optional per-entry `profiles` scoping. The main installer synchronizes with pruning; standalone installation prunes only with `--prune`.

```bash
bash bin/install-skills.sh --profile work --dry-run --prune
bash bin/install-skills.sh --profile work --check
bash bin/install-skills.sh --profile work --list
```

PowerShell uses `& .\bin\install-skills.ps1` with the same flags. `--check` delegates update checking to Vercel and can exit nonzero when updates exist. After reviewing a legacy conflict, `--migrate-legacy` backs up conflicting entries under `~/.agents/skill-migration-backups/`. Vercel owns downloaded files/lockfiles; `~/.agents/.vercel-skillstack.json` records managed names. Pruning is limited to manifest or previously managed names, not unrelated skills.

Per-machine toggles: `node bin/skills-toggle.mjs off pr`, `node bin/skills-toggle.mjs on pr`, and `node bin/skills-toggle.mjs status`. These change `<config>/skill-toggles.json` and OpenCode permissions, not skill files or Codex permissions. Default-disabled dispatch skills are applied only when no explicit choice exists; legacy toggle files remain unchanged.

## Ponytail, RTK, context-mode

Ponytail is a pinned native plugin; its exact pin lives in [`bin/lib/config.mjs`](bin/lib/config.mjs). The installer creates `~/.config/ponytail/config.json` with `lite` as default only if absent, and backs up stale Ponytail skill directories. `/ponytail` is a **global** mode switch shared by agents and sessions, not an automatic per-agent optimization. See [Codex migration](MIGRATION.md#codex) for its separate hook-trust step.

RTK is excluded from the OpenCode path because its V2 hook is unsupported. Only `--with-rtk` requests installation and initialization for Codex. Presence does not prove effective command rewriting.

context-mode is opt-in, local-only, and not installed by this stack. **Never enable the paid Gateway.** Its local output index can retain sensitive data without a documented secret-redaction guarantee; reduced output is not a guaranteed cost saving. Read [optional tools](docs/optional-tools.md#context-mode) before enabling it.

## Testing and CI

Run `npm ci` to install pinned development dependencies, then `npm test` and `npm run lint`. [`bin/test.mjs`](bin/test.mjs) discovers top-level `bin/*.test.mjs`. Tests cover generation/permissions, deployment/restore, configuration edits, skill policy, translator fail-open behavior and Doctor with isolated fixtures/stubs.

The [CI workflow](.github/workflows/ci.yml) declares Ubuntu, macOS and Windows × Node 22.20 and 24, running `npm ci`, `npm test` and `npm run lint`. This is a configured matrix, not a claim that those jobs have passed. Tests do not prove real package installation, live plugin activation, provider authentication, model quality or rendered browser correctness. See the [workflow verification matrix](docs/workflow-verification.md).

## Known limits

- **UNVERIFIED:** Windows junction behavior and integration on other target machines.
- **UNVERIFIED:** live translator/Ponytail activation on the actual OpenChamber/OpenCode server and end-to-end translation with authenticated models.
- **UNVERIFIED:** Codex lifecycle-hook trust and effective RTK rewriting on the target machine.
- **UNVERIFIED:** context-mode integration, sensitive-output handling and workload-specific savings.
- Profiles are assignments, not availability guarantees.
- OpenCode permissions are an admission policy, not an OS sandbox: a permitted shell or read tool can still reach files that a textual prohibition forbids, so secret handling is behavioural rather than enforced at the value level.
- Windows symlinked or junctioned config directories are not exercised by the test suite; deployment writes atomically via a temp file plus rename and does not verify junction semantics.
- Live plugin activation and Codex hook trust are not verified in CI.
- Doctor does not yet show per-role effective assignments, verify activation hooks, or establish functional MCP connectivity; its current checks are not an end-to-end health certificate.

## References

- [Migration and rollback](MIGRATION.md), [shared engineering rules](myagents/global.md), [repository rules](AGENTS.md), [optional tools](docs/optional-tools.md)
- [Workflow verification](docs/workflow-verification.md)
- [OpenCode v2 plugin API](https://opencode.ai/v2/docs/build/plugins/), [OpenCode instructions](https://opencode.ai/docs/instructions/)
- [Vercel Skills CLI](https://github.com/vercel-labs/skills), [Ponytail](https://github.com/DietrichGebert/ponytail)
- [RTK supported agents](https://github.com/rtk-ai/rtk/blob/develop/docs/guide/getting-started/supported-agents.md), [context-mode](https://github.com/mksglu/context-mode)
