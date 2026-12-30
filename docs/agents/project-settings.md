# Project settings

Use `pipeline` for the procedure.

| Question | Here |
| --- | --- |
| Merge | Show by default. For «сделай» or «реализуй», show the working result, checked draft PR and evidence. Set the [Issue](issue-tracker.md) to `waiting` with a link and the decision needed. Stop before merging |
| Merge approval | «Сделай и влей» or «вливай» → use the same Issue and PR, return a waiting Issue to `in-progress`, confirm the revision, checks and review, mark ready and merge with `land.py` without asking again |
| After the merge | A push to `main` starts Harness and automatically publishes the checked image to GHCR on success. The site keeps its current version. «Влей без выпуска» stops here. If merging would also deploy or cause a forbidden effect, stop before merging |
| Installation | Only an explicit «выпусти» or «задеплой» for the agreed change authorizes [deployment](#release). A pending merge still needs its own permission |
| Owner decisions | Even a small real mailing requires the owner’s explicit instruction. Follow the [release rules](#release) for migrations and rollback |
| Delivery | PR into `main` |
| Workplace | A task worktree from fresh `origin/main` |
| Checks | `npm run check`, `npm run build`, unit tests, the stand test of the changed operation. A migration must suit the previous release: [the rule](../design/deploy.md#правило-для-миграций) |
| CI | Harness, on the PR. After the merge of the same tree `main` only builds and publishes the image; a different tree, a night with new commits and a manual run check everything. A red night files an Issue. `tools/checks/scope.py` names the route in its log and holds the table of jobs and paths: add a new job, or a new path that touches storage or delivery, there |
| Verification | The skill `verify-author-platform` |
| Tests | [testing.md](testing.md) |
| Shared between sessions | The stand slots of the Mac, one light and one full: [stand.md](stand.md). The look of step 3 needs the light one. After the review bring the stand to the commit Harness is checking. A stand waiting for the owner frees its slot with `./stand stop --light`; `up --light` brings it back with its data |

## Routes

- "Small" here is the layout: spacing, size, colour, order, wording and responsive behaviour in `apps/web`. Its one subagent looks at the changed screens on the stand at 390 and 1280 px. Every other change except documents is full.
- Always full here, besides the common list: offers, sessions, bot delivery, the stand.
- Several implementers of one spec: one of them at a time holds the stand, and one at a time writes migrations.

## Release

[How it works](../design/deploy.md). Use the authorized, checked `main` revision as `<SHA>`. Compare the entire change since the running version with the assignment. Hold installation if it would include unrelated or deferred work.

1. What will change: `python3 tools/deploy.py plan <SHA>`.
   - «Выпускать нечего» → the release is done and the site keeps its earlier SHA. Skip the steps below and report it.
   - «Опасная миграция» → read the whole migration and judge every line of it: the key opens the file, so a dropped constraint must not carry a `DELETE` through. [What counts](../design/deploy.md#кто-разрешает).
     - People's data stay whole in every line, such as a dropped constraint, trigger, view or function → the permission to release covers it: add `--allow-migration <name>` to `plan` and `apply` yourself. The report names the migration, what was lifted and whether the previous version works without it.
     - One line deletes, renames or overwrites people's data and the owner did not know it, or you cannot tell → stop and ask the owner about that migration by name: its lines from `plan`, what each does to the data and to the previous version.
   - A line that `plan` shows without stopping, such as an `UPDATE` with `WHERE` → judge it by the same two points.
   - Another refusal → remove the cause if it is yours, otherwise report.
2. Red night: look for an open Issue «Ночной прогон Harness не прошёл». It names the failed jobs: hold every release that touches their area until the Issue explains the cause, and fix a fault of the product first.
3. Before: `python3 tools/deploy.py status` shows the current short SHA: `python3 tools/checks/live.py $(git rev-parse <it>)`. It compares the pages, the price, the lesson and all five services with what the owner expects. Settle what fails before the release: [the private file](../design/deploy.md#что-видит-гость) is missing or behind the site → ask the owner what is on sale and which lesson is open, then correct the file: an offer with its price, `"closed"` or `"waitlist"`.
4. Release: `python3 tools/deploy.py apply <SHA>`. It ends with an error → `python3 tools/deploy.py status`, follow what `apply` printed and report. «Работает прежняя версия» or «работает прежняя» in its output means the return is done: `rollback` would go one release too far. Run `rollback` only when `apply` itself names it.
5. Check: `python3 tools/checks/live.py <SHA>`, then open the changed place on the live site as a guest. The release is done when the command exits with 0. Its error is a failure of the release:
   - A page text changed on purpose → correct `PAGES` in `live.py`. The owner changed the price, the sales or the lesson → correct the private `live-check.json`. Repeat the check.
   - «Не удалось прочитать состояние» or «идёт выпуск» → repeat it once the server answers.
   - A stopped, restarting, unhealthy or older service, or a page that stays broken → report it to the owner with the lines of the command. The previous version returns by step 6.
6. Previous version back: see that `status` names `<SHA>` as current, then `python3 tools/deploy.py rollback` once. The images return, the database does not: ask first only when the release carried a migration that needed `--allow-migration`, whoever gave the key.

## Clean up

After the merge, from the primary checkout. Remove only what this task made and what is idle.

1. In every worktree of the task, those of the implementers included: close its browser session and run `./stand finish`. It removes the stands of that worktree with their data. An implementer's worktree gets this before `implement-spec` removes it. Keep a stand the owner asked to keep.
2. Confirm that main contains the branch head, then remove the worktree with the tool that made it, delete the local branch and prune. GitHub deletes the remote branch.
3. Look at the worktree list, the branches and `./stand budget`. Report what stays and why.
