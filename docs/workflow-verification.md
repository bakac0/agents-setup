# Workflow verification and acceptance

This page separates fixture evidence from live acceptance. Passing stubs do not prove signed-out Orca Desktop behavior, model inference, real Backlog.md compatibility or native Windows/WSL integration. Use synthetic content only. Perform live operations only with workplace and account authorization.

## Observed local checks

On 2026-12-07, in the `feat/work-inbox` checkout on macOS with Node **v26.3.1**:

| Command | Observed result |
|---|---|
| `npm test` | Exit 0; 185 tests, 181 passed, 0 failed, 4 skipped (local macOS, Node v26.3.1). Node 22.20/24 and Windows counts come from CI |
| `npm run lint` | Exit 0; `node --check` passed for `bin/*.mjs` and `bin/lib/*.mjs` |
| `node bin/inbox.mjs --help` | Exit 0; top-level synopsis matches the [operator guide](work-inbox.md) |
| `node bin/inbox.mjs <command> --help` | Exit 0 for init, list, board, triage and brief; prints command-specific usage without loading configuration |
| `orca repo add --help`, `orca terminal create --help`, `orca agent launch --help`, `orca agent installed --help` | Previously observed exit 0; local command syntax inspected, no workspace or agent launched |
| `npm ci` | **Not run**: `node_modules` was already present; no dependency installation/network-parity result claimed |

The existing CI matrix remains Ubuntu/macOS/Windows × Node **22.20/24**, running `npm ci`, `npm test` and `npm run lint`. No secret-dependent or live integration job was added. Those matrix runs were **not observed here**. Local Node 26 output is not evidence of Node 22/24 execution. The lint command is a syntax check, not a style audit.

The four tests skipped locally are Windows-only cases in `bin/install.test.mjs`:

1. `downloaded PowerShell installer scripts retain Internet zone provenance`
2. `PowerShell installer download fails if Internet zone provenance cannot be recorded`
3. `Windows installer scripts can hash files despite an inherited module path`
4. `Windows uv preflight rejects bootstrapping that policy will block`

Run `node --test bin/install.test.mjs` on native Windows; policy-dependent tests may still skip, so record actual reasons. Conversely, several installer/version-observation tests explicitly skip **on** Windows because they use POSIX stubs; the matrix does not replace the real CLI checks below.

## Acceptance matrix

Test names below are existing exact names or identifying name prefixes. Commands run from the setup checkout and use isolated fixtures.

| Acceptance case | Fixture tests and command | What the evidence establishes / remaining gap |
|---|---|---|
| **Profile separation** | `node --test bin/deploy-config.test.mjs bin/doctor.test.mjs bin/inbox.test.mjs` — `work injects every model, persists profile and is idempotent`; home equivalent; `flag overrides environment which overrides persisted profile`; `dry-run home switch writes nothing and a clean home deployment creates no inbox tooling`; `home deployment preserves local inbox configuration byte-identically`; `home profile restore preserves local inbox configuration byte-identically`; `init requires work profile, an absolute configured directory and ownership confirmation`; selected-profile diagnostics | Separate temporary configurations, dry-run behavior and byte-identical inbox config across profile changes are fixture-backed. Real per-host installation and authorization remain **UNVERIFIED**. |
| **Visible list without Orca identity** | `node --test bin/backlog.test.mjs bin/inbox.test.mjs` — pinned init/version/status rewrite tests; `list emits structured JSON with only a config file and no work-profile gate`; `board uses a plain task list when no interactive TTY is available`; `triage updates title, status, project and issue while preserving user edits`; brief tests with and without a reference; unknown-project, missing-config and help tests | Offline fixture list, board fallback, triage and project-explicit brief are covered. Actual pinned upstream CLI, interactive terminal, reference opening and signed-out Orca Desktop with panel absent remain **UNVERIFIED**. |
| **Shared engineering workflow** | `node --test bin/agents.test.mjs bin/deploy-codex.test.mjs bin/model-identity.test.mjs bin/doctor.test.mjs` — `direct-question-route permits zero children and keeps repair ownership explicit`; `builder-worker routing stays supervised and limited to nonoverlapping writers`; `shared routing and review instructions are provider-neutral`; `worker-primary-codex-excluded keeps every Builder subagent but generates no worker specialist`; `codex-work-inherits leaves model and reasoning effort to the session`; `alias-and-variant-identity` tests; `installed-model-drift reports configured and installed variants`; `source-policy-not-runtime labels permission validation without claiming enforcement` | Generated policy/mapping contracts are covered. Zero-child behavior, real one-Builder repair, live worker reporting, actual child prohibition and integrated concurrent results remain **UNVERIFIED** until exercised on a disposable project. Source policy is not a sandbox. |
| **Quality and rollout** | `npm test`; `npm run lint`; `node --test bin/install.test.mjs bin/state.test.mjs bin/deploy-config.test.mjs` — `finalize records setup revision and observed versions after plugin resolution`; `reproducibility observation upgrades old state and tolerates unavailable tools`; profile deploy/restore preservation tests | Observed checks are above. [README](../README.md), [operator guide](work-inbox.md) and [migration](../MIGRATION.md) cover installation/update, local setup, viewing, triage, handoff and removal. `npm ci`, fresh CI matrix results, substantive independent review and the live/platform checks below are not claimed complete. |

## Operator checks still UNVERIFIED

Replace angle-bracket placeholders before running. Use a disposable work-owned inbox and product repository where possible; configure them as described in the [guide](work-inbox.md). Never test profile switching on a production configuration without approval.

### Per-host profiles

Run only each host's column from the setup checkout:

| Work PC | Home PC |
|---|---|
| `node bin/install.mjs --profile work --dry-run` | `node bin/install.mjs --profile home --dry-run` |
| `node bin/install.mjs --profile work` | `node bin/install.mjs --profile home` |
| `node bin/doctor.mjs --profile work` | `node bin/doctor.mjs --profile home` |
| `node bin/doctor.mjs --profile work --with-model` | `node bin/doctor.mjs --profile home --with-model` |

Expected: preview makes no installation/config writes; each real deployment saves its profile and correct translator; selected-profile catalog inspection performs no inference. Initialization requires work, while list/board remain usable from a valid local config. A profile change leaves `work-inbox.json` byte-identical. Record `setupRevision` and `observedVersions` from each `<config>/stack-state.json`, plus any warnings. Catalog presence is not authenticated inference.

### Orca Desktop signed out, optional panel absent

Sign out of Orca Desktop and leave `ebrgr.backlog-md` uninstalled. Create one synthetic task with the configured real Backlog.md CLI, then view it from the setup checkout:

```bash
cd "<inbox>"
backlog task create "Synthetic acceptance task" -d "Synthetic acceptance criteria" --ref "https://example.test/tasks/1"
cd "<setup>"
node bin/inbox.mjs list --profile work
orca repo add --path "<inbox>" --kind folder
orca terminal create --worktree "path:<inbox>" --command "node <setup>/bin/inbox.mjs board"
```

Expected: a local folder workspace named Work Inbox, one visible synthetic task, its exact source reference, no Orca identity requirement and no panel dependency. Preserve inner quotes if `<setup>` contains spaces; see the guide. With the actual task ID:

```bash
node bin/inbox.mjs triage --profile work --task TASK-1 --title "Synthetic reviewed task" --status Accepted --project product
node bin/inbox.mjs brief --profile work --task TASK-1 --project product
node bin/inbox.mjs triage --profile work --task TASK-1 --status Dismissed
```

Expected: title/status changes visible in the board; brief identifies only the configured product repository, labels the supplied reference untrusted and launches nothing. Explicitly select that project, edit acceptance criteria and hand the approved brief to its coordinator. Never launch a developer in the inbox.

### Actual engineering behavior and worker permissions

On a disposable product fixture, ask a straightforward code question: expect zero children. Request a known small bug fix: expect one Builder, a reproduction/regression check and a passing targeted rerun; failed checks go back to that owner. Authorize model use separately; no quota fallback to a paid route.

```bash
orca agent installed
orca agent launch --agent opencode2 --worktree "path:<project>" --focus --json
orca skills get orchestration --full
```

Expected: the installed ID exists; select OpenCode's internal `builder-worker` role and verify its actual provider/model/variant, worktree and ability to report. Program selection is `--agent opencode2`, not `--model`. `agent launch` alone proves no supervision: use the installed Run/task/worker guide for a supervised worker and retain its report. Verify configured child prohibition at runtime rather than inferring it from generated policy. For two genuinely independent edits, assign nonoverlapping paths to at most two writers, obtain both reports and run the combined fixture's checks. Otherwise use one Builder. Do not create work just to exercise concurrency.

### Native Windows and WSL, separately

Provision the real pinned CLI on each target, then use its configured executable/JS path in a new work-owned directory with spaces. Do not use `.cmd`/`.bat` or network-resolving `npx`. For a native Windows executable in PowerShell:

```powershell
& '<backlogCli>' --version
Set-Location '<new inbox directory>'
& '<backlogCli>' init 'Work Inbox' --no-git --defaults --integration-mode none --backlog-dir backlog --config-location folder
& '<backlogCli>' task list --json
& '<backlogCli>' board
Set-Location '<setup>'
node bin/inbox.mjs init --profile work --inbox-dir '<new inbox directory>' --confirm-work-owned
node --test bin/inbox.test.mjs bin/backlog.test.mjs bin/install.test.mjs
```

For a `.js`/`.mjs` path, replace `& '<backlogCli>'` with `node '<backlogCli>'`. Configure this inbox before the adapter `init` step. Expected: version exactly `1.57.4`, `backlog/config.yml`, structured task-list envelope accepted by the adapter, statuses `New/Accepted/Done/Dismissed` after adapter initialization, interactive board and literal titles/paths containing spaces/metacharacters. Record policy-dependent skips and do not mistake fixture execution for installed CLI validation.

In WSL use Linux Node/npm and a separately configured Linux executable/path. Run from a fresh disposable inbox:

```bash
"<backlogCli>" --version
"<backlogCli>" init "Work Inbox" --no-git --defaults --integration-mode none --backlog-dir backlog --config-location folder
"<backlogCli>" task list --json
"<backlogCli>" board
```

For a JS entry point prefix each command with `node`. Then run `node bin/inbox.mjs init --profile work --inbox-dir "<inbox>" --confirm-work-owned` and the same focused `node --test` command from the Linux setup checkout. Record WSL distro/runtime separately; native Windows results do not validate WSL, or vice versa.

## Known contract gaps and UNVERIFIED limits

- **Location contract:** every init requires an absolute `--inbox-dir` matching config plus `--confirm-work-owned`; no automatic `~/WorkInbox` default exists. Named-cloud checks cannot prove syncing is absent. The outside-cloud/work-owned rule remains an operator obligation.
- **Removal lifecycle:** no inbox uninstall command exists. Profile changes do not alter the inbox config or data; removal is a separately authorized local-file operation.
- **Live Orca:** signed-out Desktop, the optional panel, actual installed program IDs, launch/handoff and supervised completion are **UNVERIFIED**. The current [orchestration page](https://orca.dev/docs/cli/orchestration) names `opencode2`; the installed list remains authoritative.
- **Real Backlog.md:** the pinned 1.57.4 binary, native interactive board and compatibility beyond the fixture are **UNVERIFIED** locally.
- **Platforms:** native Windows and WSL integration are **UNVERIFIED** locally.
- **Runtimes:** Node 22.20 and 24 were not run locally; only the declared CI matrix covers them, and fresh matrix results were not observed.
- **Engineering behavior:** authenticated inference, provider/model availability and live routing/worker behavior remain **UNVERIFIED** as described above.
