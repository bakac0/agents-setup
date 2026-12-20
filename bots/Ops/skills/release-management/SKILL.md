---
name: release-management
description: Prepare or verify a multi-service release by country, compare GitLab tags, trace Jira issues and draft a Slack update with Allure results.
---

# Check release readiness

1. Establish the release identifier, target environment, requested services and countries. Build one row per selected service and country. Resolve the previous deployed revision and candidate tag or SHA for each row from authorized evidence. Flag unknown baselines and conflicting tag targets.
2. Compare the exact revisions. Verify ancestry before describing changes as additions. For divergent histories list removals and reversions separately. Link merged MRs and confirmed Jira keys. Deduplicate shared issues, preserve service mappings and flag unmatched changes.
3. Match required GitLab jobs, Allure runs and approvals to the candidate revision and target. Record dependencies, deployment order and rollback reference. Classify each row as ready, blocked or unverified. A passing run for another country or SHA cannot clear a row.
4. Return the matrix and a short Slack draft with release scope, changes, blockers, owners and evidence links. Group follow-up results under the intended release thread. Leave the draft in chat unless posting to that destination was authorized.
5. For an explicitly authorized operation, recheck each target immediately beforehand. Reuse an existing matching tag or thread. Stop the affected operation on conflicting state or an ambiguous response, inspect actual state and report partial results. Verify each mutation separately. Permission to tag does not authorize deployment, Jira edits or announcements.
