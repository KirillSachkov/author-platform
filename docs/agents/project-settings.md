# Project settings

The `pipeline` skill holds the order of work, from the owner's words to the live site. Here is what this project decides.

| Question | Here |
| --- | --- |
| Delivery | PR into `main` |
| Workplace | A task worktree from fresh `origin/main` |
| Checks | `npm run check`, `npm run build`, unit tests, the stand test of the changed operation. A migration must suit the previous release: [the rule](../design/deploy.md#правило-для-миграций) |
| CI | Harness, on the PR and again on `main`. `tools/checks/scope.py` chooses its jobs by changed paths: a new path that touches storage or delivery is added there |
| Verification | The skill `verify-author-platform` |
| Tests | [testing.md](testing.md) |
| Shared between sessions | The stand slots of the Mac, one light and one full: [stand.md](stand.md). The look of step 3 needs the light one. After the review bring the stand to the commit Harness is checking. A stand waiting for the owner frees its slot with `./stand stop --light`; `up --light` brings it back with its data |

## Routes

- "Small" here is the layout: spacing, size, colour, order, wording and responsive behaviour in `apps/web`. Its one subagent looks at the changed screens on the stand at 390 and 1280 px. Any other change of the program is full.
- Always full here, besides the common list: prices and offers, sessions, bot delivery, the stand.
- Several implementers of one spec: one of them at a time holds the stand, and one at a time writes migrations.

## Release

[How it works](../design/deploy.md). The commit is the newest of `main` that contains yours and has a green Harness: `<SHA>` below.

1. What will change: `python3 tools/deploy.py plan <SHA>`. It names something a migration removes or renames → ask the owner and wait. It refuses → remove the cause if it is yours, otherwise report. The release carries every commit it lists.
2. Before: `python3 tools/checks/live.py $(git rev-parse <the short SHA that status shows as current>)`.
3. Release: `python3 tools/deploy.py apply <SHA>`. It ends with an error → `python3 tools/deploy.py status`, follow what `apply` printed and report. «Работает прежняя версия» or «работает прежняя» in its output means the return is done: `rollback` would go one release too far. Run `rollback` only when `apply` itself names it.
4. Check: `python3 tools/checks/live.py <SHA>`, then open the changed place on the live site as a guest. A text changed on purpose → correct `PAGES` in `live.py` or the private `live-check.json`.
5. Previous version back: see that `status` names `<SHA>` as current, then `python3 tools/deploy.py rollback` once. The images return, the database does not: when the plan named a removal, ask first.

## Clean up

After the merge, from the primary checkout. Remove only what this task made and what is idle.

1. In the task worktree close your browser session and run `./stand finish`. It removes this worktree's stands and their data. Keep a stand the owner asked to keep.
2. Confirm that main contains the branch head, then remove the worktree with the tool that made it, delete the local branch and prune. GitHub deletes the remote branch.
3. Look at the worktree list, the branches and `./stand budget`. Report what stays and why.
