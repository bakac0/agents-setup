# Workflow verification and acceptance

This page separates fixture evidence from live acceptance. Passing stubs do not prove Slack installation, signed-out Orca Desktop behavior, model inference or native Windows/WSL integration. Use synthetic content only. Perform live operations only with workplace and account authorization.

## Observed local checks

On 2026-12-07, in the uncommitted `feat/work-inbox` checkout on macOS with Node **v26.3.1**:

| Command | Observed result |
|---|---|
| `npm test` | Exit 0; 244 tests, 240 passed, 0 failed, 4 skipped (local macOS, Node v26.3.1). Node 22.20/24 and Windows counts come from CI |
| `npm run lint` | Exit 0; current script is `node --check bin/*.mjs` |
| `node bin/inbox.mjs --help` | Exit 0; top-level synopsis matches the [operator guide](work-inbox.md) |
| `node bin/inbox.mjs <subcommand> --help` | Exit 0 for init, enable, listen, disable, capture, triage, brief, recover, status and board; prints command-specific usage without loading configuration |
| `orca repo add --help`, `orca terminal create --help`, `orca agent launch --help`, `orca agent installed --help` | Exit 0; local command syntax inspected, no workspace or agent launched |
| `npm ci` | **Not run**: `node_modules` was already present; no dependency installation/network-parity result claimed |

The existing CI matrix remains Ubuntu/macOS/Windows × Node **22.20/24**, now running `npm ci`, `npm test`, `npm run lint`. No secret-dependent or live integration job was added. Those matrix runs were **not observed here**. Local Node 26 output is not evidence of Node 22/24 execution. The lint command is the existing syntax check, not a new recursive/style audit.

The four tests skipped locally are Windows-only cases in `bin/install.test.mjs`:

1. `downloaded PowerShell installer scripts retain Internet zone provenance`
2. `PowerShell installer download fails if Internet zone provenance cannot be recorded`
3. `Windows installer scripts can hash files despite an inherited module path`
4. `Windows uv preflight rejects bootstrapping that policy will block`

Run `node --test bin/install.test.mjs` on native Windows; policy-dependent tests may still skip, so record actual reasons. Conversely, several installer/version-observation tests explicitly skip **on** Windows because they use POSIX stubs; the matrix does not replace the real CLI checks below.

## Acceptance matrix

Test names below are existing exact names or identifying name prefixes. Commands run from the setup checkout and use isolated fixtures, not real Slack messages.

| Acceptance case | Fixture tests and command | What the evidence establishes / remaining gap |
|---|---|---|
| **Profile separation** | `node --test bin/deploy-config.test.mjs bin/inbox-lifecycle.test.mjs bin/inbox-lock.test.mjs bin/doctor.test.mjs` — `work injects every model, persists profile and is idempotent`; home equivalent; `flag overrides environment which overrides persisted profile`; `dry-run home switch writes nothing and a clean home deployment creates no inbox tooling`; `stale work environment cannot listen or capture against a home deployment`; `work-to-home switch revokes generation, stops listener and requires explicit re-enable`; `profile switch waits for an in-flight capture and leaves no partial receipt`; control-lock exclusion/stale-PID tests; selected-profile diagnostics | Separate temporary configurations, dry-run/no-home-intake behavior, revocation and control-lock serialization are fixture-backed. Capture/recovery use control outer/writer inner locking; revocation uses control only. Real per-host installation and authorization remain **UNVERIFIED**. |
| **Slack capture** | `node --test bin/slack-intake.test.mjs bin/slack-socket.test.mjs bin/inbox-store.test.mjs bin/inbox.test.mjs bin/backlog.test.mjs` — `owner reaction captures the exact selected message after durable persistence`; `another user reaction is acknowledged as irrelevant without Slack reads`; `a thread reply retains its exact reply timestamp and canonical thread permalink`; `a missing item_user does not reject an owner reaction`; `an approved bot assignment captures structured fields without retaining raw event text`; other-employee/self/unapproved-channel tests; denied/changed permalink tests; `bot-then-reaction, remove/re-add and replay create at most one candidate`; concurrent capture/crash/archive/deleted-tombstone/missing-marker tests; `Socket Mode uses injected transports and persists before acknowledging`; `reconnect uses bounded exponential backoff`; `apps.connections.open respects Retry-After before reconnecting`; transient-create backoff/max-attempt tests; `listener drains due receipts on start, reconnect and a periodic clock tick`; `manual resolve verifies the exact accessible message and returns its canonical permalink` | Owner/reply/approved-assignee fixtures produce one matching candidate with exact source identifiers. Other-user/employee/self/unapproved-channel fixtures produce none. Denied reads produce a blocked receipt and no invented card. Duplicate/replay cases retain one candidate. Durable retries use 30/60/120/240-second delays and block after five failures; recover and listener drains retry only due pending receipts. Real workspace permissions, source schema and end-to-end delivery remain **UNVERIFIED**. Recovery is reconciliation plus due task creation, not Slack history replay. |
| **Visible list without Orca identity** | `node --test bin/backlog.test.mjs bin/inbox.test.mjs` — `board uses a plain task list when no interactive TTY is available`; `disable retains private data, blocks capture and still permits offline list and board`; `triage preserves unrelated edits and brief prints an editable untrusted-source handoff without launching` | Offline fixture list, triage and project-explicit brief are covered. Actual pinned upstream CLI, interactive terminal, reference opening and signed-out Orca Desktop with panel absent remain **UNVERIFIED**. |
| **Shared engineering workflow** | `node --test bin/agents.test.mjs bin/deploy-codex.test.mjs bin/model-identity.test.mjs bin/doctor.test.mjs` — `direct-question-route permits zero children and keeps repair ownership explicit`; `builder-worker routing stays supervised and limited to nonoverlapping writers`; `shared routing and review instructions are provider-neutral`; `worker-primary-codex-excluded keeps every Builder subagent but generates no worker specialist`; `codex-work-inherits leaves model and reasoning effort to the session`; `alias-and-variant-identity` tests; `installed-model-drift reports configured and installed variants`; `source-policy-not-runtime labels permission validation without claiming enforcement` | Generated policy/mapping contracts are covered. Zero-child behavior, real one-Builder repair, live worker reporting, actual child prohibition and integrated concurrent results remain **UNVERIFIED** until exercised on a disposable project. Source policy is not a sandbox. |
| **Quality and rollout** | `npm test`; `npm run lint`; `node --test bin/install.test.mjs bin/state.test.mjs bin/inbox-lifecycle.test.mjs` — `finalize records setup revision and observed versions after plugin resolution`; `reproducibility observation upgrades old state and tolerates unavailable tools`; `restoring a home profile revokes enabled intake and retains backlog data and receipts` | Observed checks are above. [README](../README.md), [operator guide](work-inbox.md) and [migration](../MIGRATION.md) cover installation/update, opt-in, disable, viewing, downtime and recovery. `npm ci`, fresh CI matrix results, substantive independent review and the live/platform checks below are not claimed complete. |

## Operator checks still UNVERIFIED

Replace angle-bracket placeholders before running. Use a disposable work-owned inbox and product repository where possible; configure them as described in the [guide](work-inbox.md). Never test profile switching on a production consumer without approval. Keep evidence free of tokens and real workplace message content.

### Per-host profiles

Run only each host's column from the setup checkout:

| Work PC | Home PC |
|---|---|
| `node bin/install.mjs --profile work --dry-run` | `node bin/install.mjs --profile home --dry-run` |
| `node bin/install.mjs --profile work` | `node bin/install.mjs --profile home` |
| `node bin/doctor.mjs --profile work` | `node bin/doctor.mjs --profile home` |
| `node bin/doctor.mjs --profile work --with-model` | `node bin/doctor.mjs --profile home --with-model` |

Expected: preview makes no installation/config writes; each real deployment saves its profile and correct translator; selected-profile catalog inspection performs no inference. Home initializes no inbox, requests no work tokens and opens no Slack connection. Record `setupRevision` and `observedVersions` from each `<config>/stack-state.json`, plus any warnings. Catalog presence is not authenticated inference.

### Live Slack, authorized operator only

After app approval, local token injection and work configuration:

```bash
node bin/inbox.mjs init --profile work --inbox-dir "<inbox>" --confirm-work-owned
node bin/inbox.mjs enable --profile work
node bin/inbox.mjs listen --profile work
```

In another terminal:

```bash
node bin/inbox.mjs status --profile work
node bin/inbox.mjs list --profile work
```

React to a synthetic thread reply with the configured emoji; remove and re-add it, then restart the listener and repeat. Expected: one card and a canonical link to the exact reply, no duplicate or overwritten triage. Have another user react: no candidate. If a bot source is approved, post one matching synthetic assignment and one for another employee: only the matching assignment produces a card; reacting to it adds no second card. Keep real sources disabled without reviewed schema evidence.

With administrator approval, deny selected-message access in the disposable channel and repeat. Expected: sanitized blocked receipt under `<inbox>/.agents-setup/receipts/`, no fabricated title/card. Inspect `<inbox>/.agents-setup/status.json` locally for heartbeat, connection, pending count, last capture and sanitized error code; do not publish raw receipt contents.

```bash
node bin/inbox.mjs disable --profile work
node bin/inbox.mjs status --profile work
node bin/inbox.mjs list --profile work
```

Expected: intake stops, configuration is disabled, data/list remain. Re-enable only deliberately. For an approved profile-switch drill, run `node bin/deploy-config.mjs --profile home --dry-run`, inspect, then `node bin/deploy-config.mjs --profile home`; the consumer should stop and subsequent captures be gated even with a stale work environment. Restore work with `node bin/deploy-config.mjs --profile work`; expect intake still disabled until explicit `enable`. Test reconnect/retry and source downtime without claiming offline Slack replay. Fixture coverage now serializes revocation with in-flight capture; repeat the approved profile-switch drill on the real host before relying on that guarantee operationally.

### Orca Desktop signed out, optional panel absent

Sign out of Orca Desktop; leave `ebrgr.backlog-md` uninstalled. Use configured synthetic Slack identifiers for manual capture from the setup checkout:

```bash
node bin/inbox.mjs capture --profile work --url "https://company.slack.com/archives/C01234567/p1733563200123456" --title "Synthetic acceptance task" --project product
node bin/inbox.mjs list --profile work
orca repo add --path "<inbox>" --kind folder
orca terminal create --worktree "path:<inbox>" --command "node <setup>/bin/inbox.mjs board"
```

Expected: a local folder workspace named Work Inbox, one visible synthetic task, exact source reference, no Orca identity requirement and no panel dependency. Preserve inner quotes if `<setup>` contains spaces; see the guide. With the actual task ID:

```bash
node bin/inbox.mjs triage --profile work --task TASK-1 --title "Synthetic reviewed task" --status Accepted --project product
node bin/inbox.mjs brief --profile work --task TASK-1 --project product
node bin/inbox.mjs triage --profile work --task TASK-1 --status Dismissed
```

Expected: title/status changes visible in the board; brief identifies only the configured product repository, labels source text untrusted and launches nothing. Explicitly select that project, edit acceptance criteria and hand the approved brief to its coordinator. Never launch a developer in the inbox.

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
node --test bin/inbox.test.mjs bin/inbox-store.test.mjs bin/backlog.test.mjs bin/install.test.mjs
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

## Known contract gaps

These discrepancies were found by comparing the approved plan with current source. They are **not resolved by documentation** and must not be reported as completed acceptance:

- **Location contract:** first init now requires an absolute `--inbox-dir` matching config plus `--confirm-work-owned`; no automatic `~/WorkInbox` default exists. `confirmOutsideCloudSync:true` still bypasses named-cloud checks (`bin/lib/inbox-config.mjs`). The outside-cloud/work-owned rule remains an operator obligation, not fully enforced.
- **Marker search:** reconciliation searches `backlog/tasks/` and `backlog/archive/tasks/`, not all `backlog/**/*.md` as the plan stated. This intentionally avoids accepting copied markers in arbitrary notes; valid cards moved elsewhere are not established recoverable.
- **Removal lifecycle:** no deployment/inbox uninstall command exists to demonstrate the plan's removal-path revocation requirement. Removal is an operator disable/stop/retain-data procedure, not verified automatic cleanup.
- **Orca documentation changed:** the brief's reviewed docs omitted `opencode2`, but the current [orchestration page](https://orca.dev/docs/cli/orchestration) names it. Local help confirms command shape only; `orca agent installed` and signed-out runtime verification remain necessary.

Context7 documentation lookup was unavailable due to quota. Existing code/examples, the supplied brief, installed Orca help, and current Orca terminal/orchestration/catalog pages were inspected instead. No live Slack, Desktop sign-out, native Windows/WSL or inference acceptance is claimed.
