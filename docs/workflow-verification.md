# Workflow verification and acceptance

This page separates fixture evidence from live acceptance. Passing stubs do not prove model inference, live subagent dispatch or native Windows/WSL integration. Use synthetic content only. Perform live operations only with workplace and account authorization.

## Observed local checks

On 2026-12-07, in this checkout on macOS with Node **v26.3.1**:

| Command | Observed result |
|---|---|
| `npm test` | Exit 0; 163 tests, 159 passed, 0 failed, 4 skipped (local macOS, Node v26.3.1). Node 22.20/24 and Windows counts come from CI |
| `npm run lint` | Exit 0; `node --check` passed for `bin/*.mjs` and `bin/lib/*.mjs` |
| `npm ci` | **Not run**: `node_modules` was already present; no dependency installation/network-parity result claimed |

The existing CI matrix remains Ubuntu/macOS/Windows × Node **22.20/24**, running `npm ci`, `npm test` and `npm run lint`. No secret-dependent or live integration job was added. Those matrix runs were **not observed here**. Local Node 26 output is not evidence of Node 22/24 execution. The lint command is a syntax check, not a style audit.

The four tests skipped locally are Windows-only cases in `bin/install.test.mjs`:

1. `downloaded PowerShell installer scripts retain Internet zone provenance`
2. `PowerShell installer download fails if Internet zone provenance cannot be recorded`
3. `Windows installer scripts can hash files despite an inherited module path`
4. `Windows uv preflight rejects bootstrapping that policy will block`

Run `node --test bin/install.test.mjs` on native Windows; policy-dependent tests may still skip, so record actual reasons. Conversely, several installer/version-observation tests explicitly skip **on** Windows because they use POSIX stubs; the matrix does not replace the live checks below.

## Acceptance matrix

Test names below are existing exact names or identifying name prefixes. Commands run from the setup checkout and use isolated fixtures.

| Acceptance case | Fixture tests and command | What the evidence establishes / remaining gap |
|---|---|---|
| **Profile separation** | `node --test bin/deploy-config.test.mjs bin/doctor.test.mjs` — `work injects every model, persists profile and is idempotent`; home equivalent; `flag overrides environment which overrides persisted profile`; `home-only-catalog validates only the selected profile without inference`; selected-profile diagnostics | Separate temporary configurations and selected-profile diagnostics are fixture-backed. Real per-host installation and authorization remain **UNVERIFIED**. |
| **Shared engineering workflow** | `node --test bin/agents.test.mjs bin/deploy-codex.test.mjs bin/model-identity.test.mjs bin/doctor.test.mjs` — `direct-question-route permits zero children and keeps repair ownership explicit`; `delegation uses native subagents and forbids Orca orchestration`; `shared routing and review instructions are provider-neutral`; `Codex deploy preserves all Builder specialists`; `codex-work-inherits leaves model and reasoning effort to the session`; `alias-and-variant-identity` tests; `installed-model-drift reports configured and installed variants`; `source-policy-not-runtime labels permission validation without claiming enforcement` | Generated policy/mapping contracts are covered. Zero-child behavior, real one-Builder repair, native subagent reporting, enforcement of the child spawning restriction and integrated concurrent results remain **UNVERIFIED** until exercised on a disposable project. Source policy is not a sandbox. |
| **Quality and rollout** | `npm test`; `npm run lint`; `node --test bin/install.test.mjs bin/state.test.mjs bin/deploy-config.test.mjs` — `finalize records setup revision and observed versions after plugin resolution`; `reproducibility observation upgrades old state and tolerates unavailable tools`; profile deploy/restore preservation tests | Observed checks are above. [README](../README.md) and [migration](../MIGRATION.md) cover installation/update, profiles, deployment, backups and rollback. `npm ci`, fresh CI matrix results, substantive independent review and the live/platform checks below are not claimed complete. |

## Operator checks still UNVERIFIED

Replace angle-bracket placeholders before running. Use a disposable product repository where possible. Never test profile switching on a production configuration without approval.

### Per-host profiles

Run only each host's column from the setup checkout:

| Work PC | Home PC |
|---|---|
| `node bin/install.mjs --profile work --dry-run` | `node bin/install.mjs --profile home --dry-run` |
| `node bin/install.mjs --profile work` | `node bin/install.mjs --profile home` |
| `node bin/doctor.mjs --profile work` | `node bin/doctor.mjs --profile home` |
| `node bin/doctor.mjs --profile work --with-model` | `node bin/doctor.mjs --profile home --with-model` |

Expected: preview makes no installation/config writes; each real deployment saves its profile and correct translator; selected-profile catalog inspection performs no inference. Record `setupRevision` and `observedVersions` from each `<config>/stack-state.json`, plus any warnings. Catalog presence is not authenticated inference.

### Native OpenCode delegation

In a disposable project, open OpenCode with the `orchestrator` role. Ask a straightforward question and verify that it starts zero children. Request a small known fix and verify that one configured Builder runs as an OpenCode subagent, returns its result to the coordinator and runs the relevant check. For parallel fixes, verify that independent Builders own separate paths. Confirm that the coordinator uses OpenCode’s subagent facility for all dispatches.

### Native Windows and WSL, separately

Run `npm test` and `npm run lint` on native Windows and in WSL, then run the applicable per-host preview and Doctor checks above. Use Linux Node/npm in WSL. Record policy-dependent skips and do not mistake fixture execution for target-machine validation. Native Windows results do not validate WSL, or vice versa.

## Known contract gaps and UNVERIFIED limits

- **Platforms:** native Windows and WSL integration are **UNVERIFIED** locally.
- **Runtimes:** Node 22.20 and 24 were not run locally; only the declared CI matrix covers them, and fresh matrix results were not observed.
- **Engineering behavior:** authenticated inference, provider/model availability and live routing and subagent behavior remain **UNVERIFIED** as described above.
