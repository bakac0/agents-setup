# Optional tools

The installer treats CLI installation failures as warnings and continues. It adds
no runtime dependencies to this repository. Review third-party installers before
running them; `--help` and `--dry-run` preview this installer's selected steps.

## ast-grep

Install manually with `npm install -g @ast-grep/cli@0.51.3`. The exact version was
verified against the [npm registry](https://registry.npmjs.org/@ast-grep%2fcli/0.51.3).
The installer attempts this optional step by default, but preserves any existing
`sg` or `ast-grep` executable. Check `sg --help`: on some systems `sg` is an
unrelated command; use `ast-grep` in that case.

Use it for syntax-aware searches, codemods, and syntax-shape bans. Prefer grep for
literal searches and Serena for reference-aware symbol renames. Check the
project's existing linter before adding a rule; duplicate enforcement adds noise.
See the [ast-grep guide](https://ast-grep.github.io/guide/quick-start.html).

## Modern Web Guidance

Install manually with `npx --yes modern-web-guidance install`. The installer is
skipped by default. `node bin/install.mjs --with-frontend-tools` shows the step and
prints this command, but never runs it: the
[upstream installer](https://github.com/GoogleChrome/modern-web-guidance-src) is
an interactive wizard, and `--yes` accepts only npx's package prompt, not the
wizard's configuration choices. Run the command in a terminal where you can answer
the wizard.

Use it only for frontend work involving browser APIs, CSS, accessibility, or web
compatibility. Skip it for backend, CLI, and infrastructure work. It is not an
entry in this repository's global skill manifest.

## Graphify

Manual CLI install: `uv tool install graphifyy` (the package name has two trailing
`y` characters). Upstream's separate `graphify install` command configures agent
integration; neither command is run by this repository. See
[Graphify's installation guide](https://github.com/Graphify-Labs/graphify#install).

Consider it when an explicitly requested graph connects code with documentation,
schemas, or other non-code material. A code-only graph duplicates Serena + grep,
so Graphify is not wired into the installer, skills, or hooks. Skip it for ordinary
code navigation; do not add automatic rebuild hooks as part of this setup.

## context-mode

Opt in manually to the local OpenCode plugin with
`opencode plugin add context-mode`; see the
[upstream installation instructions](https://github.com/mksglu/context-mode#install).
It is not installed, registered, or enabled by this repository.

Use it only when large tool outputs need a searchable local index and targeted
reads are insufficient. Skip it for routine output, when another output filter
already handles the task, or when persistence of sensitive output is unacceptable.
Indexed tool output is stored by default in
`~/.context-mode/projects/<key>/context.db`. There is no documented secret
redaction guarantee: keep secrets out of indexed commands and treat the database
as sensitive local data.

Fewer output bytes do not guarantee lower cost. The maintainer's
[six-short-task benchmark](https://github.com/mksglu/context-mode/blob/main/bench/evidence/gateway/README.md)
measured **+2.2% cost** for the local v2 plugin versus no plugin (Claude Code,
Opus 5.5; not an OpenCode result). This is a workload-specific measurement, not a
universal estimate. **Never enable the paid Context Mode Gateway** in this setup;
it is a separate hosted subscription, not the local plugin.

## Agent Browser (not adopted)

Agent Browser is a Rust CLI browser tool that returns ref-based page snapshots
instead of raw DOM dumps, so an agent can act on compact, addressable elements.
It was evaluated as a lightweight alternative for agent-driven navigation, but it
has no story for running the project's own Playwright test suite, and installing
two interchangeable browser tools would duplicate responsibility: `@playwright/cli`
remains the single browser tool here.

Revisit this only if Playwright CLI becomes a limitation.
