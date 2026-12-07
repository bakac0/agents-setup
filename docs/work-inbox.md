# Work Inbox operator guide

Keep potential work in a private local list. Capture is deterministic and spends no model quota. You decide when to accept an item, choose a repository and hand an edited brief to its coordinator. Home never needs this setup.

## Prerequisites and location

- Install/deploy the [work profile](../README.md#install-or-update). Both resolved and saved deployed profiles must be `work` for initialization, enabling and mutations.
- Choose **`~/WorkInbox`** as the recommended default, or another work-owned directory outside the setup checkout, all product repositories and cloud synchronization. Confirm ownership and sync exclusions yourself. No directory is automatically selected: `inboxDir` must be an absolute path; JSON does not expand `~`.
- Provision **Backlog.md 1.57.4** locally using your approved installation process. Set `backlogCli` to its absolute native executable or `.js`/`.mjs` entry point. Windows `.cmd`/`.bat` shims and `npx` are refused. Capture never resolves a package from the network. The normal installer does not install this optional CLI.
- Save an adapted copy of [`examples/work-inbox.json`](../examples/work-inbox.json) at `<opencode config>/work-inbox.json`. The config directory resolves from `OPENCODE_CONFIG_DIR`, then `$XDG_CONFIG_HOME/opencode`, then `~/.config/opencode`.

Replace every example path and ID. Keep `enabled:false`; generate a fresh UUID for `generation` (for example, `node -e "console.log(require('node:crypto').randomUUID())"`). Set `workspace.id` and `workspace.hosts` to the approved workspace, `owner` to your employee Slack ID, `channels` to the public-channel allowlist, and `emoji` to the reaction name without colons. `projects` maps explicit aliases such as `product` to absolute local repositories. Leave `botSources` disabled until reviewed below. Do not put credentials in JSON; secret-looking fields are rejected.

The adapter rejects setup/project overlap and ancestor Git checkouts, including resolved symlink paths. Cloud-directory name checks are not proof that syncing is absent. Do not use `confirmOutsideCloudSync` to bypass the location requirement; the current validator's override is a known safety gap, recorded in [verification](workflow-verification.md#known-contract-gaps).

## Initialize, opt in and stop

Run from the setup checkout after configuring the local paths:

```bash
node bin/inbox.mjs --help
node bin/inbox.mjs init --profile work --inbox-dir /absolute/path/WorkInbox --confirm-work-owned
node bin/inbox.mjs enable --profile work
node bin/inbox.mjs status --profile work
```

The first initialization requires both `--inbox-dir` (an absolute path matching configured `inboxDir`) and `--confirm-work-owned`; it refuses to choose or create a default directory implicitly. Re-initializing the configured directory does not require the flags. Initialization verifies the exact CLI version and runs the pinned equivalent of:

```bash
backlog init "Work Inbox" --no-git --defaults --integration-mode none --backlog-dir backlog --config-location folder
```

It requires `backlog/config.yml`, sets statuses `New`, `Accepted`, `Done`, `Dismissed` with `New` as default, and creates `.agents-setup/receipts/` and `.agents-setup/status.json`. Backlog treats its last status, `Dismissed`, as terminal; verify board behavior before relying on closed-task summaries. The CLI does not install a daemon or a supervisor.

Have your approved OS credential store or work environment inject exactly these variables into the listener process:

- `AGENT_STACK_SLACK_BOT_TOKEN`
- `AGENT_STACK_SLACK_APP_TOKEN`

Never paste values into shell history, config, task files, commits, reports or logs. Use a reviewed credential-store wrapper that exports them only to the process; do not add a second credential-provider configuration. Then start one foreground consumer:

```bash
node bin/inbox.mjs listen --profile work
```

Ctrl-C stops it. To revoke intake and retain private data:

```bash
node bin/inbox.mjs disable --profile work
node bin/inbox.mjs status --profile work
```

List/board still work when disabled. Capture, triage, brief and recovery currently require enabled work configuration. `disable` waits for an in-flight capture or blocked-receipt transaction. Control-lock acquisition times out after 10 seconds, so disable may fail with a lock error rather than wait indefinitely. A profile switch away from work revokes enabled intake; returning to work requires explicit `enable`. A stale `AGENT_STACK_PROFILE=work` cannot override a saved deployed home profile. Do not share inbox/config/credentials with the home host.

Top-level `--help` lists all commands. `node bin/inbox.mjs <subcommand> --help` (or `-h`) prints that command's synopsis and exits successfully without loading configuration.

## Slack app approval

Use [`examples/slack-app-manifest.json`](../examples/slack-app-manifest.json) and its [scope notes](../examples/slack-app-manifest.md). Obtain workplace approval before installation or scope changes. The baseline is an internal app in **Socket Mode**, using an outbound work-host connection, bot OAuth scope `reactions:read` and bot event `reaction_added`. The separate app-level credential needs `connections:write`. Invite the bot to configured public channels and verify actual access/membership. No posting scope is requested.

The listener selects only the configured workspace, owner reaction, emoji, message item and allowlisted channel. It reads the selected message with `reactions.get` and resolves the exact message with `chat.getPermalink`. The reacting user is `event.user`; `item_user` is not ownership and may be absent. Reply timestamps stay exact strings. Inaccessible or changed messages become sanitized blocked receipts, not guessed tasks.

For a reviewed public-channel assignment bot, additionally request `channels:history` and `message.channels`; retain the reaction scope/event. The config example deliberately contains this **disabled** source:

```json
{
  "id": "assignment-v1",
  "enabled": false,
  "channel": "C01234567",
  "appId": "A01234567",
  "botId": "B01234567",
  "format": "assignment-v1",
  "assigneeMap": {"employee-42": "U01234567"}
}
```

The supported synthetic anchored format is:

```text
ASSIGNMENT v1 | assignee=employee-42 | issue=ABC-123 | title=Fix export
```

Before enabling a real source, supply a redacted event retaining workspace/channel IDs, sender app/bot IDs, message subtype, exact timestamp, the structured assignee field and stable issue ID. Include assignment and reassignment examples explaining retries versus deliberate new assignments. Redact workplace message content and all credentials. A source using another format needs reviewed parser/fixture work; setting `enabled:true` alone does not add a schema. Quoted mentions, self-events, other employees and unmatched sender/channel combinations are not assignments. Automatic reassignment interpretation is excluded.

## Manual capture, viewing and triage

During listener downtime, manual capture needs no Slack token, but does need initialized, explicitly enabled work configuration. Replace the synthetic URL with a copied canonical permalink from a configured host/channel. Quote the entire reply URL, including its query string:

```bash
node bin/inbox.mjs capture --profile work --url "https://company.slack.com/archives/C01234567/p1733563200123456?thread_ts=1733563000.000001&cid=C01234567" --title "Review export failure" --project product
node bin/inbox.mjs list --profile work
node bin/inbox.mjs board --profile work
```

`--project` is optional during capture. No shortened or foreign URLs are accepted. By default, manual capture is offline: it does not fetch the message, infer its title or verify remote accessibility. Add `--resolve` to verify the exact accessible message with `reactions.get` and obtain its canonical permalink with `chat.getPermalink` before writing a receipt. This explicit mode requires an `xoxb` token in `AGENT_STACK_SLACK_BOT_TOKEN`; it refuses missing tokens before any receipt or task write and does not use the app token. List emits structured JSON; board opens the terminal UI on a TTY and otherwise uses a plain upstream task list. Neither viewing command requires Slack credentials or a model.

Use the actual ID from `list` instead of `TASK-1` below:

```bash
node bin/inbox.mjs triage --profile work --task TASK-1 --title "Fix export retry" --status Accepted --project product --issue ABC-123
node bin/inbox.mjs triage --profile work --task TASK-1 --status Done
node bin/inbox.mjs triage --profile work --task TASK-1 --status Dismissed
node bin/inbox.mjs brief --profile work --task TASK-1 --project product
```

Triage requires at least one of `--title`, `--status`, `--project`, `--issue`. Statuses are exactly `New`, `Accepted`, `Done`, `Dismissed`. Project aliases must exist in config. Issue keys allow letters, digits, dots, underscores and hyphens, up to 100 characters. Titles must contain 1–500 characters. Preserve source markers, references and receipt files when editing through Backlog.md. Brief prints editable goal, explicit repository, acceptance criteria and source, labels Slack content untrusted, and launches nothing. Fill missing acceptance criteria before handoff.

## Recovery and locks

```bash
node bin/inbox.mjs status --profile work
node bin/inbox.mjs recover --profile work
```

`status` reports configuration, resolved/deployed profile, gating, initialization and only token-presence booleans. Its `listener` object exposes only `pid`, `heartbeat`, `connection`, `generation`, `pending`, `lastCapture` and `lastErrorCode`; `receipts` contains `total`, `committed`, `pending` and `blocked` counts. The listener health source is `<inbox>/.agents-setup/status.json`. This file may be stale after a crash; verify process liveness.

Receipts key each workspace/channel/exact timestamp/owner combination. Concurrent delivery, repeated reaction, remove/re-add and bot-then-reaction reconcile to the same card. Committed receipts remain tombstones even after archive/deletion. Do not delete receipts to force recreation or overwrite user-edited titles/statuses.

Recovery first reconciles unresolved receipts with valid task source markers and references under `backlog/tasks/` and `backlog/archive/tasks/`; a matching marker commits the receipt without another create. A failed create remains `pending` with `attempts`, `errorCode:"CREATE_FAILED"` and `nextAttemptAt`. Only due pending receipts are retried. The delays after failures one through four are 30, 60, 120 and 240 seconds (`30s * 2^(n-1)`, capped at 15 minutes). The fifth failed attempt becomes `blocked` with `errorCode:"LAST_ATTEMPT_FAILED"` and no next attempt. Other unresolved post-create outcomes still block for marker inspection rather than risk a duplicate.

`recover` drains currently due receipts once. The listener also drains them asynchronously on start, after reconnect and on a 30-second tick; these operations are serialized rather than busy-looped. For blocked receipts, inspect `errorCode`, the card marker and canonical reference; resolve the inconsistency instead of blindly retrying. The listener reconnects with bounded backoff and respects rate limits, but neither recovery nor reconnect replays Slack history: events missed while the computer sleeps are **not guaranteed to replay**.

If a lock error names a dead PID, independently confirm that process is gone before:

```bash
node bin/inbox.mjs recover --profile work --force
```

`--force` is the explicit stale-lock confirmation for control and writer locks. A live PID is refused even with force; unreadable locks require inspection. Never unlink a live lock or start multiple consumers for the same source.

Capture, blocked-receipt persistence, recovery and triage hold the short-lived control lock outside the writer lock. Profile revocation and home-profile publication hold the control lock without taking the writer lock. An in-flight capture therefore finishes its receipt/task transaction before revocation proceeds; a capture that acquires the lock after revocation reloads gating and aborts before writes. This prevents a profile switch from leaving a partial receipt or task.

## Signed-out Orca terminal and project handoff

The account-free baseline is a local folder and terminal board, without a panel or Orca cloud connector. **Signed-out Desktop behavior still needs operator verification.** Replace `<inbox>` and `<setup>` with absolute paths:

```bash
orca repo add --path "<inbox>" --kind folder
orca terminal create --worktree "path:<inbox>" --command "node <setup>/bin/inbox.mjs board"
```

Name the workspace **Work Inbox** in Orca. The command runs from the inbox, not the setup checkout. If the setup path contains spaces, preserve quotes in the startup command; POSIX example:

```bash
orca terminal create --worktree "path:<inbox>" --command 'node "/absolute/setup path/bin/inbox.mjs" board'
```

Use that terminal's work environment/config selection. View the card and open its exact reference. Generate the brief from the setup checkout, edit it, explicitly select the intended product repository/worktree in Orca, and paste the approved brief into that project's OpenCode `orchestrator`. Never launch a developer against Work Inbox.

For an authorized disposable local worker, first inspect installed program IDs:

```bash
orca agent installed
orca agent launch --agent opencode2 --worktree "path:<project>" --focus --json
```

`--agent opencode2` selects the OpenCode v2 program, not a model. Select the internal primary role **`builder-worker`** before implementation, and verify actual role, provider/model/variant and worktree. Do not use `--model opencode2`. The original reviewed docs did not name `opencode2`; the current orchestration page does, but the installed list remains authoritative. Never substitute an unavailable route silently.

`agent launch` is a launch/handoff, not supervised completion tracking. A coordinator needing supervision must use the installed `orca skills get orchestration --full` Run/task/worker workflow. Keep one worker level and at most two independent writers, with one owner per overlapping path; failed checks return to their owner. If orchestration is unavailable, use the ordinary single-Builder route. [Verification](workflow-verification.md) describes the still-unverified runtime checks.

### Optional panel

The reviewed [catalog entry](https://orca.dev/plugins/ebrgr/backlog-md-orca) is **`ebrgr.backlog-md` v0.1.0**, requiring **Orca >=1.4.259**. It is **community, unreviewed, full access**: it can read files, use the network and run programs. Install only after operator review; this setup does not install it. Missing/declined plugins or a signed-out catalog must leave the terminal board usable.

The panel watches `backlog/config.yml` in the focused workspace. Work Inbox shows the cross-project personal list; switching to a product workspace changes its view. Its **Dispatch worker** action is not a supervised Run and does not wait for a report. Use the project coordinator instead.

## Alternatives and exclusions

- **Jira:** If approved assigned issues already cover the queue, use the native Tasks → Jira drawer instead. Start with `assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`; validate signed-out browsing/worktree launch locally. Retain the existing canonical Jira issue and its key. Review audience before creating an issue from Slack: Jira Cloud thread syncing can copy prior and future replies, and unsync does not remove old comments. Verify Data Center behavior separately.
- **GitHub Issues:** Use an approved private team repository if it is already the tracker. Review the issue shortcut's prefilled source, link, destination, assignee and Slack confirmation before submission. Do not create a competing ticket for an existing canonical issue.
- **Slackbot Tasks / To-dos:** If a custom app cannot be approved, use private manual discovery/digests where available, then manually capture selected original links. A digest should group duplicates and flag uncertain ownership. No automatic bridge from native Slack lists to the Orca panel is verified.
- **Existing approved n8n:** A documented alternative only, not implemented here. For collection while the PC sleeps, verify Slack signatures on the production webhook, use an approved persistent destination readable from work, and deduplicate using trusted workspace/channel/timestamp/owner IDs even if the outer event ID is missing. Choose **one active consumer per source**; do not run it alongside local intake for that source.
- **Excluded:** Orca Bots → Slack, Orca cloud connectors/webhooks requiring Orca sign-in; private-channel/DM intake; whole-workspace scans; automatic ticket creation, automatic development or model interpretation; automatic n8n installation/implementation. Existing Slack/Jira/GitHub work authorization is separate from an Orca identity.

The inbox is a personal intake list, not a second company tracker. Keep one canonical company ticket; preserve its key/reference when accepting a local item.
