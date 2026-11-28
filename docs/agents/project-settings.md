# Project settings

Implement in a task worktree. Deliver through a PR to main. Before merge, require independent review, a green Harness on the final PR revision and applicable behaviour checks. Use the pinned check documented in README. Add application checks with implementation.
Run owner-gate against docs/agents/owner-gate.md before merge.
After merge, remove the merged task branch and worktree and stop task-owned stands and processes.
For key journeys and user-visible changes, an independent verifier checks the built application. Stage the report and synthetic evidence in .evidence/ and present them in the PR. Use a short video for journeys and expected versus observed results for money and permissions. When a decision is due, send the owner the PR link and a concrete question.
Use docs/agents/testing.md for test selection.

Read [local stand ownership](../design/local-stand.md) before starting or changing local services. Use one worktree per task and the shared resource admission mechanism across worktrees. Include the owner-facing verification entry and evidence for the tested revision in each feature delivery.
