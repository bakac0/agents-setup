---
name: write-a-prd
description: Use to draft or revise product requirements, define acceptance examples, or evaluate a delivered feature against agreed behavior.
---

# Specify and verify the outcome

Read the request and existing specification first. Keep stable requirement IDs when revising. Distinguish commitments, assumptions and unresolved choices. Use the user's language and the project's format.

For a new specification, give the actor, current problem, desired result, explicit exclusions and the smallest usable release. Include a success signal without inventing a baseline or target. Map each requirement to an observable example with an initial state, action and expected result. Include the most relevant failure, empty state or permission boundary. Avoid constraining implementation unless a real contract requires it.

For example, AC-2 starts with zero matching rows. When the user exports a CSV, the file opens with the agreed header and zero data rows. Treat this as a proposed behavior until supported by the request or existing contract.

For acceptance, compare each agreed case with test output or observed behavior at the supplied revision. Report passed, failed or unverified per ID. Identify the smallest reproducer or missing evidence for each gap. Reply to the current owner without changing scope or silently accepting an untested case.
