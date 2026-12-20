---
name: verify-this
description: Test one measurable claim about a fix, regression, performance change or observed behavior and report the strength of the evidence.
---

# Compare like with like

1. Translate the claim into an input, an action and an observable pass condition. Use an agreed threshold for quantitative promises. Never pick a target after seeing results. Keep latency and throughput distinct. Do not infer an unmeasured metric.
2. Identify the exact candidate and, for comparative claims, the correct baseline. Include relevant uncommitted changes. Match the user-facing interface, data, dependencies and environment. Use existing isolated checkouts or trusted artifacts. Leave the reviewed tree unchanged.
3. Run the smallest safe comparison. Check that the old case actually exercises the failure. For timing, use equivalent warmup and repeated measurements and report spread. Check that both runs did the same work. Record commands, revisions and minimal redacted evidence. Distinguish your own runs from supplied reports. Recheck if the candidate moves.
4. Return one claim verdict and the decisive observation.

- `VERIFIED` — the evidence meets every stated condition.
- `NOT VERIFIED` — a valid check contradicts the claim or misses its threshold.
- `INCONCLUSIVE` — a required baseline, environment or measurement is missing or unreliable. Give the smallest next check.

For a standalone observation, a directly observed result against a known expectation can suffice. A passing candidate alone cannot prove an improvement.

Example — for “median export time dropped by at least 20%”, 100 ms before and 90 ms after for identical output show a 10% reduction. With stable repeat measurements the claim is `NOT VERIFIED`.
