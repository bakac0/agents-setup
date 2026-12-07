# Work Inbox operator guide

Keep potential work in a private local Backlog.md inbox. Create tasks yourself, review them, choose a repository and hand an edited brief to that project's coordinator. Home never needs this setup.

## Prerequisites and location

- Install and deploy the [work profile](../README.md#install-or-update). Both the resolved and saved deployed profiles must be `work` for `init`. The other commands require only a valid config file.
- Choose **`~/WorkInbox`** or another work-owned directory outside the setup checkout, every configured project and all Git checkouts. Keep it outside cloud synchronization. JSON does not expand `~`; every configured path must be absolute.
- Provision **Backlog.md 1.57.4** locally using your approved installation process. Set `backlogCli` to its absolute native executable or `.js`/`.mjs` entry point. Windows `.cmd`/`.bat` shims and `npx` are refused. The normal installer does not install this optional CLI.
- Save an adapted copy of [`examples/work-inbox.json`](../examples/work-inbox.json) at `<opencode config>/work-inbox.json`. The config directory resolves from `OPENCODE_CONFIG_DIR`, then `$XDG_CONFIG_HOME/opencode`, then `~/.config/opencode`.

The complete config shape is:

```json
{
  "schemaVersion": 1,
  "inboxDir": "/absolute/path/to/WorkInbox",
  "backlogCli": "/absolute/path/to/backlog",
  "projects": {
    "product": "/absolute/path/to/product-repository"
  }
}
```

Replace every placeholder. `projects` maps aliases used by triage and briefs to absolute local repositories. The adapter rejects setup/project overlap, ancestor Git checkouts and recognized cloud-directory names after resolving symbolic links and missing path segments. Name checks cannot prove synchronization is absent; confirm ownership and sync exclusions yourself.

## Initialize

Run from the setup checkout:

```bash
node bin/inbox.mjs --help
node bin/inbox.mjs init --inbox-dir /absolute/path/WorkInbox --confirm-work-owned --profile work
```

Both `--inbox-dir` and `--confirm-work-owned` are required whenever you initialize. The directory must be absolute and match configured `inboxDir`; no default is selected implicitly. Initialization verifies the exact CLI version and runs the pinned equivalent of:

```bash
backlog init "Work Inbox" --no-git --defaults --integration-mode none --backlog-dir backlog --config-location folder
```

It requires `backlog/config.yml`, refuses an unexpected upstream status layout, and sets statuses to `New`, `Accepted`, `Done`, `Dismissed` with `New` as default. Backlog treats its last status, `Dismissed`, as terminal; verify board behavior before relying on closed-task summaries.

Top-level `--help` lists the five commands. `node bin/inbox.mjs <command> --help` (or `-h`) prints that command's synopsis and exits successfully without loading configuration.

## Create, list and board

Create a task with the configured Backlog.md CLI from the inbox directory. For example:

```bash
cd /absolute/path/WorkInbox
backlog task create "Review export failure" -d "Review the export logs." --ref "https://example.test/tasks/42"
```

For a `.js`/`.mjs` entry point, invoke it with `node` instead. Add acceptance criteria and a source reference when they are known. You can also create a minimal task without a reference and fill it in during triage.

View the inbox from the setup checkout:

```bash
node bin/inbox.mjs list --profile work
node bin/inbox.mjs board --profile work
```

`list` emits a JSON object with `schemaVersion:1`, `kind:"task-list"` and a `tasks` array. `board` opens the Backlog terminal UI when both stdin and stdout are interactive; otherwise it prints the plain task list. Neither command needs a model or an Orca identity.

## Triage and brief

Use the actual ID from `list` instead of `TASK-1`:

```bash
node bin/inbox.mjs triage --task TASK-1 --title "Fix export retry" --status Accepted --project product --issue ABC-123 --profile work
node bin/inbox.mjs triage --task TASK-1 --status Done --profile work
node bin/inbox.mjs triage --task TASK-1 --status Dismissed --profile work
node bin/inbox.mjs brief --task TASK-1 --project product --profile work
```

Triage requires at least one of `--title`, `--status`, `--project` or `--issue`. Statuses are exactly `New`, `Accepted`, `Done`, `Dismissed`. Project aliases must exist in config. Issue keys allow letters, digits, dots, underscores and hyphens, up to 100 characters. Titles must contain 1–500 characters.

Project and issue values live in the task's `agents-setup-metadata` HTML comment. Triage updates that block without replacing unrelated description text or acceptance criteria. Brief prints an editable Goal, Repository, Acceptance criteria and Source. It uses the task's first reference, or `No source reference` when none exists. The untrusted-source warning appears only when a reference exists. The command prints text and launches nothing; review and edit it before handoff.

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

Use that terminal's work environment/config selection. Generate the brief from the setup checkout, edit it, explicitly select the intended product repository/worktree in Orca, and paste the approved brief into that project's OpenCode `orchestrator`. Never launch a developer against Work Inbox.

For an authorized disposable local worker, first inspect installed program IDs:

```bash
orca agent installed
orca agent launch --agent opencode2 --worktree "path:<project>" --focus --json
```

`--agent opencode2` selects the OpenCode v2 program, not a model. Select the internal primary role **`builder-worker`** before implementation, and verify actual role, provider/model/variant and worktree. Do not use `--model opencode2`. The installed list remains authoritative; never substitute an unavailable route silently.

`agent launch` is a launch/handoff, not supervised completion tracking. A coordinator needing supervision must use the installed `orca skills get orchestration --full` Run/task/worker workflow. Keep one worker level and at most two independent writers, with one owner per overlapping path; failed checks return to their owner. If orchestration is unavailable, use the ordinary single-Builder route.

### Optional panel

The reviewed [catalog entry](https://orca.dev/plugins/ebrgr/backlog-md-orca) is **`ebrgr.backlog-md` v0.1.0**, requiring **Orca >=1.4.259**. It is **community, unreviewed, full access**: it can read files, use the network and run programs. Install only after operator review; this setup does not install it. Missing/declined plugins or a signed-out catalog must leave the terminal board usable.

The panel watches `backlog/config.yml` in the focused workspace. Work Inbox shows the cross-project personal list; switching to a product workspace changes its view. Its **Dispatch worker** action is not a supervised Run and does not wait for a report. Use the project coordinator instead.

## Limits

- There is no daemon, supervisor, remote connection or automatic intake. New items come from `backlog task create` followed by explicit triage.
- There is no uninstall command. Profile switching does not revoke or otherwise change the inbox config or data. Retain or remove local files only under your workplace retention policy and explicit authorization.
- The inbox is a personal list, not a second company tracker. Keep one canonical company ticket and preserve its key/reference when accepting a local item.
