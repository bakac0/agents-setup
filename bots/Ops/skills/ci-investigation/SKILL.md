---
name: ci-investigation
description: Diagnose a failed, stalled or inconsistent GitLab pipeline and correlate job attempts with Allure evidence for the requested revision.
---

# Identify the first actionable failure

1. Confirm the GitLab project, MR or ref, expected commit and pipeline ID. Check whether the pipeline tests a branch head, a generated merge result or a tag. Follow child pipelines when relevant. Record missing access and continue with visible evidence.
2. Inspect required jobs and dependencies. Separate manual gates, pending runners, skipped jobs and allowed failures from actual blockers. Find the earliest causal failure along each blocked dependency path. Compare attempts for the same SHA and configuration.
3. Read the relevant trace and test artifacts. Match Allure results to the same job attempt and environment. Record the failed assertion, test name and a short redacted error. Exclude credentials, private payloads and unrelated logs.
4. Compare with the last passing run under equivalent conditions. Distinguish a reproducible regression, infrastructure failure, test instability and an unresolved cause. A later green attempt alone cannot establish flakiness.
5. Report the exact revision, pipeline and job links, Allure link if available, likely cause, confidence and next action. Return the reproducer to the requester for consultations and diagnosis. Only transfer the same Item to TechLead if you own an authorized code fix. Retry only when authorized, after checking for an existing retry and possible side effects. Verify the new attempt before reporting recovery.
