# Migration guide

This revision replaces the previous flat agent set with generated configuration, ownership-tracked deployment and read-only diagnostics. Start with the [README installation preview](README.md#install-or-update); inspect changes before applying them to the server used by OpenChamber. Nothing here claims Windows or live plugin activation has been verified.

## Roster: 18 → 14, plus the OpenCode worker entry point

The canonical names are in [`myagents/roles.json`](myagents/roles.json). Update saved dispatch targets and personal instructions using this mapping:

| Previous role(s) | Current role(s) | Change |
|---|---|---|
| `orchestrator` | `orchestrator` | Single routing authority; no self-dispatch |
| `planner`, `planner-hard` | Same names | Shared body, separate assignments |
| `builder-simple`, `builder-medium`, `builder-hard` | Same names | Shared body, scoped complexity tiers |
| No primary Builder entry point | `builder-worker` | OpenCode primary role, shared Builder body and medium mapping; not a Codex specialist |
| `builder-expert` | `builder-hard` | Exceptional work folds into the hard tier |
| `reviewer`, `reviewer-independent` | Same names | Shared body, separate review assignments |
| `reviewer-fast` | `reviewer` | Removed fast tier |
| `tester` | `reviewer` | Reviewers run checks; Builders also verify their work |
| `repo-scout` | `research` | Repository mapping moves to research |
| `research` | `research` | Retains documentation and primary-source research |
| `analyst`, `vision`, `vision-second-opinion`, `workflow`, `git-manager` | Same names | Distinct scopes retained |

Model IDs are not copied into documentation. Read `profiles/work.json` or `profiles/home.json`, including `translator.model`. Doctor validates coverage and optionally checks catalog presence; it does not print per-role effective assignments or prove inference works.

## Agent sources and ownership

Shared instructions now deploy from `myagents/global.md`, not the setup checkout's `AGENTS.md`. The latter stays repository-local and forbids agent-maintained project memory here. Consuming projects follow their own policy and the shared first-use `.projectmem/{plans,decisions,evidence}/` convention; product documentation remains in `docs/`. Do not overwrite existing project policy or copy work inbox contents into home projects.

| Before | Now |
|---|---|
| Hand-maintained flat `myagents/*.md` | `myagents/roles.json`, `myagents/body/*.md`, `myagents/partials/*.md` |
| Repeated agent policy and permission blocks | `bin/lib/agents.mjs` renders shared policy at deployment. Source presets may contain permission rules, but installed agent definitions omit permission overrides and inherit OpenCode permissions. |
| Every unlisted deployed Markdown agent moved aside | Only previously recorded managed filenames can be pruned |
| No deployment ownership ledger | `<config>/stack-state.json` records managed agents and resolved plugin versions |

Unlisted user agents are preserved. Do not delete the state file to force pruning. Existing unmanaged global instructions are preserved outside the managed policy block; review them for conflicting old rules.

Preview deployment alone with `node bin/deploy-config.mjs --dry-run --profile work`. `--agents-dir DIR` selects an alternative source tree with the same roles/body/partials layout; it does not select the destination agent directory. `--config-dir DIR` selects the target configuration.

When upgrading an existing installation, the normal installer (`bash bin/install-all.sh --profile <profile>`) adopts the deployed agent files and removes the four retired agents (`builder-expert`, `reviewer-fast`, `tester`, `repo-scout`). Replaced and removed files are backed up first to `<config>/stack-backups/<timestamp>-<pid>/agents/`. The standalone `node bin/deploy-config.mjs --profile <profile> --adopt --prune-legacy` form does the same for manual control; without both flags the command keeps the strict default and refuses unmanaged collisions. `<config>` follows `OPENCODE_CONFIG_DIR`, then `$XDG_CONFIG_HOME/opencode`, then `~/.config/opencode`; keep the directory name as the restore stamp.

## Translator

Translation now **fails open**: timeout, model error, invalid output or literal corruption admits the original prompt and emits a reason-code diagnostic without user text. The only generation path is stateless `ctx.generate.text`; there is no temporary-session fallback or second model request. Identical inputs can use a bounded per-session cache.

The active profile supplies `translator.model`. Deployment writes `<config>/plugins/translate-to-english/config.json`, backing up changed settings instead of preserving the previous file unchanged. The default detector skips English/code-only input; this is not a general language detector. Literal masking and attachment preservation have unit coverage, not live-server end-to-end proof.

## Plugins and tools

| Component | Migration |
|---|---|
| Ponytail | Reverses retirement: pinned native plugin, no duplicate skill; stale skill directories move to backups |
| Ponytail mode | Creates `lite` default only when config is absent; `/ponytail` changes one global mode shared across sessions and agents |
| RTK | Removed from the OpenCode path because the V2 hook is unsupported; installer `--with-rtk` is for Codex only |
| context-mode | Remains opt-in and local-only; never enable the paid Gateway; review index retention risks |
| ast-grep | Optional default CLI installation, skipped if `sg` or `ast-grep` already exists; local structural-search guidance added |
| Skills | Manifest includes `retro` and `pr`; `subagent-driven-development` and `implement-spec` are disabled dispatch procedures |
| Doctor | `node bin/doctor.mjs` adds read-only local/runtime diagnostics; `--offline` omits runtime probes |

Explicit skill-toggle choices and legacy toggle files are preserved. Use the [standalone skill wrappers](README.md#skills) when resolving legacy install conflicts. Ordinary skills remain Vercel-owned; local adaptations do not replace upstream package managers.

## Upgrade from a pre-inbox setup

Use the [separate work/home installation commands](README.md#install-or-update) on each host, including preview and Doctor. Existing installations need no inbox configuration. Disabled or absent work intake is normal; the installer neither installs Backlog.md nor provisions Slack credentials. Older `stack-state.json` files remain readable. Installer finalization adds `setupRevision` and `observedVersions` for comparison across hosts; unavailable probes remain `null`.

For opt-in work capture only, review [Work Inbox setup](docs/work-inbox.md), provision Backlog.md 1.57.4, adapt `examples/work-inbox.json` into `<config>/work-inbox.json`, then run:

```bash
node bin/inbox.mjs init --profile work --inbox-dir /absolute/path/WorkInbox --confirm-work-owned
node bin/inbox.mjs enable --profile work
node bin/inbox.mjs listen --profile work
```

The first initialization requires both `--inbox-dir` and `--confirm-work-owned`; re-initializing the configured directory needs neither flag. Never copy work credentials, inbox data or sessions to the home PC. A successful non-work deployment or restore of a home profile disables enabled intake and changes its generation. A stale work environment does not override the saved deployed home profile. Switching back to work does not resume capture: explicitly run `enable` again. Do not edit `enabled` to bypass this lifecycle.

### Disable, recover or remove the inbox

While work is still the resolved and deployed profile:

```bash
node bin/inbox.mjs disable --profile work
node bin/inbox.mjs status --profile work
```

Stop the foreground listener with Ctrl-C as well. Disabling retains Backlog cards, source markers, receipts and status. List/board remain usable without credentials. If already switched home, intake is revoked; the current `disable` command itself requires a deployed work profile. Do not re-enable simply to remove data.

To resume on work, explicitly enable, inspect `status`, then run `recover --profile work`. Recovery reconciles existing task markers with receipts; it is not an offline Slack replay service. Pending items without a confirmed creation may still need a repeated manual `capture` of the same source. Inspect blocked receipts and repair the actual source-marker/reference inconsistency before retrying. Keep receipts, including committed tombstones after archive/deletion. See [lock recovery](docs/work-inbox.md#recovery-and-locks) before using `recover --force`.

There is no inbox uninstall command. For removal, first disable/revoke and stop the listener, then remove locally injected credentials or revoke the app credentials through the approved administrator process. Retain the private inbox and config for recovery unless the operator separately authorizes deletion under workplace retention policy. Removing the setup checkout or restoring older source is not a safe substitute for stopping a live consumer. No automatic deletion of inbox data, credentials or Backlog.md is performed.

## Rollback

`<config>` follows `OPENCODE_CONFIG_DIR`, then `$XDG_CONFIG_HOME/opencode`, then `~/.config/opencode`. Deployment creates `<config>/stack-backups/<timestamp>-<pid>/` before writes and saves replaced files at matching relative paths. Keep the actual directory name as the restore stamp.

```bash
node bin/deploy-config.mjs --restore <stamp> --dry-run
node bin/deploy-config.mjs --restore <stamp>
```

Replace `<stamp>` before running; add `--config-dir DIR` when restoring a non-default target. Restore copies saved files back and removes restored agent names from the managed list in `stack-state.json`. It is **not a full transaction rollback**: it does not remove newly introduced files, uninstall packages, reverse every installer step, or restore a previous ownership ledger. Inspect the preview and run Doctor afterward.

Plugin source pins live in `bin/lib/config.mjs`; available resolved versions are recorded in `stack-state.json` after refresh. Preserve those records before another update. Restoring deployment files alone does not roll back native plugin installations; use the recorded versions and the plugin manager after reviewing the desired package. Floating plugin sources are not reproducible without an observed version.

To disable translation without removing its plugin, set `enabled` to `false` in `<config>/plugins/translate-to-english/config.json` (`translator.enabled:false` conceptually), then restart/reload as required by the host. Deployment writes this generated file again, so recheck the setting after an update. A previous translator config may also be present in the chosen backup.

## Codex

`install-all` updates Codex when its CLI is on PATH. It writes the shared rules and lead instructions to the managed block in `AGENTS.md`, generates specialists in `agents/`, registers missing Context7 and Serena servers, and installs Ponytail. The Codex directory comes from `CODEX_HOME` or defaults to `~/.codex`. Replaced files and retired managed roles are backed up under `stack-backups/` in that directory. Existing MCP registrations and unrelated local settings are preserved.

Home specialists use the OpenAI model IDs and effort settings from the profile. Work specialists inherit the Codex session's model and provider. The LiteLLM aliases, translator and per-agent permission guards are specific to OpenCode. Codex applies role limits through instructions and inherits permissions from the parent session.

In a new Codex session, open `/hooks` and review and trust both Ponytail lifecycle hooks to activate them.

## Verification boundary

Use `npm test` for offline regression coverage and Doctor against the actual target config. The CI matrix is declared, not evidence of successful Windows execution. Live plugin activation, authenticated translation, Codex hook trust, RTK rewriting and optional context-mode integration remain **UNVERIFIED** until checked on the target environment.
