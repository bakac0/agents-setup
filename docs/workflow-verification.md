# Workflow verification and acceptance

This page separates fixture evidence from live acceptance. Passing stubs do not prove model inference, live worker supervision or native Windows/WSL integration. Use synthetic content only. Perform live operations only with workplace and account authorization.

## Observed local checks

On 2026-12-07, in this checkout on macOS with Node **v26.3.1**:

| Command | Observed result |
|---|---|
| `npm test` | Exit 0; 163 tests, 159 passed, 0 failed, 4 skipped (local macOS, Node v26.3.1). Node 22.20/24 and Windows counts come from CI |
| `npm run lint` | Exit 0; `node --check` passed for `bin/*.mjs` and `bin/lib/*.mjs` |
| `orca repo add --help`, `orca terminal create --help`, `orca agent launch --help`, `orca agent installed --help` | Previously observed exit 0; local command syntax inspected, no workspace or agent launched |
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
| **Shared engineering workflow** | `node --test bin/agents.test.mjs bin/deploy-codex.test.mjs bin/model-identity.test.mjs bin/doctor.test.mjs` — `direct-question-route permits zero children and keeps repair ownership explicit`; `builder-worker routing stays supervised and limited to nonoverlapping writers`; `shared routing and review instructions are provider-neutral`; `worker-primary-codex-excluded keeps every Builder subagent but generates no worker specialist`; `codex-work-inherits leaves model and reasoning effort to the session`; `alias-and-variant-identity` tests; `installed-model-drift reports configured and installed variants`; `source-policy-not-runtime labels permission validation without claiming enforcement` | Generated policy/mapping contracts are covered. Zero-child behavior, real one-Builder repair, live worker reporting, actual child prohibition and integrated concurrent results remain **UNVERIFIED** until exercised on a disposable project. Source policy is not a sandbox. |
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

### Actual engineering behavior and worker permissions

On a disposable product fixture, ask a straightforward code question: expect zero children. Request a known small bug fix: expect one Builder, a reproduction/regression check and a passing targeted rerun; failed checks go back to that owner. Authorize model use separately; no quota fallback to a paid route.

```bash
orca agent installed
orca agent launch --agent opencode2 --worktree "path:<project>" --focus --json
orca skills get orchestration --full
```

Expected: the installed ID exists; select OpenCode's internal `builder-worker` role and verify its actual provider/model/variant, worktree and ability to report. Program selection is `--agent opencode2`, not `--model`. `agent launch` alone proves no supervision: use the installed Run/task/worker guide for a supervised worker and retain its report. Verify configured child prohibition at runtime rather than inferring it from generated policy. For two genuinely independent edits, assign nonoverlapping paths to at most two writers, obtain both reports and run the combined fixture's checks. Otherwise use one Builder. Do not create work just to exercise concurrency.

### Native Windows and WSL, separately

Run `npm test` and `npm run lint` on native Windows and in WSL, then run the applicable per-host preview and Doctor checks above. Use Linux Node/npm in WSL. Record policy-dependent skips and do not mistake fixture execution for target-machine validation. Native Windows results do not validate WSL, or vice versa.

## Known contract gaps and UNVERIFIED limits

- **Live Orca:** actual installed program IDs, launch/handoff and supervised completion are **UNVERIFIED**. The current [orchestration page](https://orca.dev/docs/cli/orchestration) names `opencode2`; the installed list remains authoritative.
- **Platforms:** native Windows and WSL integration are **UNVERIFIED** locally.
- **Runtimes:** Node 22.20 and 24 were not run locally; only the declared CI matrix covers them, and fresh matrix results were not observed.
- **Engineering behavior:** authenticated inference, provider/model availability and live routing/worker behavior remain **UNVERIFIED** as described above.

## Home upgrade and shared workflow checks

Run `node --test bin/agents.test.mjs bin/deploy-codex.test.mjs bin/doctor.test.mjs` to check rendered instructions, specialist model and effort settings, and configured review pairs. Doctor compares base models offline. An inherited session model can change the result at runtime.

For an optional live comparison, use an authorized local login and disposable copies of the same synthetic repository. Keep the client, model, effort and starting files fixed when comparing instructions. Check the home and work profiles separately. Do not send work data to a home account.

| Request or event | Expected observation |
|---|---|
| Ask for a plan only | The final diff is empty. No Builder starts. |
| Implement an already approved multi-file plan | No second approval for the same scope. A newly discovered destructive choice pauses only dependent work. |
| Ask for a different model to review a medium fix and a hard fix | Compare the actual Builder and reviewer model IDs in each run, ignoring effort. Report unknown identities as unverified. |
| Edit a relevant input after a passing test | The affected test runs again on the final state or the result is marked unverified. |
| Child stops at its limit, user cancels or quota runs out | A limit alone cannot prove completion. Cancellation stops work. Quota exhaustion never switches billing routes. |

Record the starting revision, observed role and model IDs, duplicate questions, checks and final diff in a sanitized local report. Keep private transcripts, tokens and account details out of Git.
