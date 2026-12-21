# Project settings

Implement in a task worktree. Deliver through a PR to main. Before merge, require independent review, a green Harness on the final PR revision and applicable behaviour checks. Use the pinned check documented in README. Add application checks with implementation.
Run owner-gate against docs/agents/owner-gate.md before merge.
For key journeys and user-visible changes, an independent verifier checks the built application. Stage the report and synthetic evidence in .evidence/ and present them in the PR. Use a short video for journeys and expected versus observed results for money and permissions. When a decision is due, send the owner the PR link and a concrete question.
Use docs/agents/testing.md for test selection.

Read [local stand ownership](../design/local-stand.md) before starting or changing local services. Use one worktree per task and the shared resource admission mechanism across worktrees. Include the owner-facing verification entry and evidence for the tested revision in each feature delivery.

## Merge authority

The lead agent for direct work or the orchestrator for a pipeline must complete
delivery without a separate owner confirmation. Apply this standing approval
at any generic approval or handoff stage. Respect explicit task holds and
resolve any outstanding decision under the [owner gate](owner-gate.md) first.

1. Complete all required checks above and resolve review findings. Fix failures
   and rerun checks. Never bypass repository protections.
2. For stacked PRs, land prerequisites first. Verify the intended base is main
   and rerun affected checks after a base change. If the head changes, repeat
   review and verification for the new revision.
3. Preserve pipeline records where applicable. Use `deliver` to merge the exact
   verified head with `gh pr merge <number> --merge --match-head-commit <sha>`.
   Confirm GitHub merged that head into main. Complete cleanup and record the
   result, including the PR link and merge commit. Report any remaining blocker.

## Task cleanup

The orchestrator owns cleanup after its workers exit. For direct work the lead
agent owns it. Preserve required results before cleanup. Coordinate from the primary
checkout after the checked revision lands in main. If the current session still
uses the task tree, hand off the exact task, path, branch and SHA to the coordinator
or resume from the primary checkout after exit. Keep cleanup pending until verified.

1. Refresh origin and verify the exact task head against main or its merged PR
   into main. Check open PR heads and bases, including stacked dependencies.
   Keep active or shared resources, unfinished changes and anything of uncertain
   ownership. For cancelled tasks require explicit disposition of unmerged work.
2. Follow the local stand and host cleanup procedures. Stop only task-owned
   services and processes. Run worktree-scoped stand commands such as
   `./stand finish` inside the verified task tree and check the result before
   removing it. Run branch and worktree removal from the primary checkout.
   Inspect ignored files and clear only known disposable
   outputs. Keep owner-requested previews, private data and session history safe.
3. Remove the clean, idle linked worktree through its managing tool. Remove the
   matching local task branch. Verify GitHub auto-deletion and prune stale tracking
   refs. If the remote branch remains, recheck dependencies and delete only with a
   lease for the verified SHA. Never force worktree removal or sweep unrelated tasks.
4. Verify the worktree list, local refs, live remote heads and owned resources.
   Report what was removed. For anything retained, give the reason, responsible
   agent and exact retry step. Retry deferred cleanup once the blocker clears.
