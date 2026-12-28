# Project settings

How a change travels from the owner's words to the live site. The skills hold the craft of each step; this file holds their order and what this project decides.

## The owner's words

| Words | Where the work ends |
| --- | --- |
| «Сделай …», the default | Merged into main, Harness on main green |
| «Сделай и выпусти», «выпусти» | On the live site, checked there |
| «Сначала покажи» | Verified, the PR kept a draft. Send the link and pictures, wait for «вливай» |
| «Проверять не нужно» | As the words above say, without asking the owner to look. Every step below still runs |
| «Обсудим», «спланируй» | An answer, a spec or tickets. No code |

Several assignments make a queue: finish one, then take the next. While one waits for the owner, go on with another.

## Pipeline

One agent leads the task from start to end and writes all the code. A subagent starts with a fresh context, judges, returns its findings and changes nothing. It appears only where the author's eye is blind: review, verify, owner gate.

1. **Task.** Take the Issue or file it: an assignment to build is the owner's word for that. Its body has the heading «Что должно работать»: three to seven results, each one a user can see or repeat. Goal or rules still open → `grill-with-docs`, or ask every question in one message. Show the list in the chat, set `in-progress`, go on.
2. **Build.** `implement` with `tdd` in a task worktree from fresh `origin/main`. The seams of [testing.md](testing.md) are the agreed ones. Checks: `npm run check`, `npm run build`, unit tests, the stand test of the changed operation.
3. **Look.** Open the changed place on a light stand and walk its main path once. A broken button found here costs a minute, at step 6 a whole round.
4. **Review.** `code-review` against `origin/main`: two subagents, Standards and Spec. Fix what holds, answer what does not. Then push once and open the PR with `deliver` and `pr`.
5. **Harness.** Wait for green on the last commit. Meanwhile refresh the stand to that commit.
6. **Verify.** One subagent runs `verify-author-platform` on the green commit. Give it the Issue, the SHA and the worktree. Your own account of the change stays with you.
7. **Owner gate.** On the full route one subagent runs `owner-gate` with [our conditions](owner-gate.md).
8. **Merge.** `python3 tools/checks/land.py merge`. It refuses a commit without a green Harness and the [records](#records). Then see Harness on main turn green; a red main is fixed or reverted before anything else.
9. **Release**, when the owner's words include it: [below](#release).
10. **Finish.** [Clean up](#clean-up) and report: what works now, what was checked, where to look, what was not checked. A mistake that cost a round → `retro`; its mechanical part becomes a lint, a type or a test.

Work that does not fit one session goes through `to-spec` and `to-tickets` first. Then take the tickets one after another, blockers first, each through steps 2–8 from its own text and the spec. `implement-spec` starts several implementers at once: only when the owner asks for that.

### After a failure

Fix every finding in one pass, run the affected tests, push. Review the difference since the last reviewed commit, wait for Harness, verify the failed items and what the fix touches. When the same step fails a third time, stop: set `waiting` and tell the owner what was tried and what you recommend.

### Records

GitHub cannot see a review or a verification, so each leaves a record on the exact commit:

```sh
python3 tools/checks/land.py record review "Два ревьюера, 3 замечания исправлены"
python3 tools/checks/land.py record verify "PASS, 6 пунктов"    # --failed for FAIL
python3 tools/checks/land.py check                               # what is still missing
```

A new commit starts without records. Repeat the text with «перенесено с <SHA>» when the new commit only merged main without conflicts and both sides left each other's behaviour alone. A change in `apps/` or `packages/` that no user can notice is recorded as «не нужна: <причина>».

## Routes

Choose by the whole diff and name the route in the PR. In doubt take the full one.

| Route | Change | Judged by |
| --- | --- | --- |
| Documents | Markdown that people read: designs, research, runbooks | You. Harness checks the links |
| Layout | Spacing, size, colour, order, wording and responsive behaviour in `apps/web` | One subagent, once, after Harness: reads the diff and looks at the changed screens at 390 and 1280 px. It counts as review and verify |
| Full | Everything else | The whole pipeline |

Always full, however small: money, prices, offers and legal wording; sign-in, sessions, roles and who sees what; personal data, stored data and migrations; contracts, bot delivery, CI, releases and the stand; agent instructions and skills.

Harness chooses its jobs by changed paths in `tools/checks/scope.py`. When a new path touches storage or delivery, extend it there.

## Evidence

The verifier's pictures and report lie in `.evidence/`, outside Git: a commit would restart Harness. Attach up to four pictures with `gh pr edit --attach` and put the table of results into the PR body. They become public, so synthetic data only.

## Merge authority

A change inside the assignment merges without another word from the owner. What needs one is in the [owner gate](owner-gate.md). Gather the owner's remarks about one screen into one PR. For stacked PRs land the prerequisite first.

## Release

Needs the owner's word for this release. [How it works](../design/deploy.md).

1. Harness on main is green for the commit and its image is published.
2. `python3 tools/deploy.py plan`. When it names something a migration removes or renames, or a refusal, tell the owner before going on.
3. `python3 tools/deploy.py apply <SHA>`, then `python3 tools/checks/live.py <SHA>`. Open the changed place on the live site as a guest. Real accounts and payments are the owner's.
4. The site fails for visitors → `python3 tools/deploy.py rollback` at once and report. When the plan named a removal, ask first: the images return, the database does not.

## Clean up

After the merge, from the primary checkout. Remove only what this task made and what is idle.

1. In the task worktree close your browser session and run `./stand finish`. It removes this worktree's stands and their data. Keep a stand the owner asked to keep.
2. Confirm that main contains the branch head, then remove the worktree with the tool that made it, delete the local branch and prune. GitHub deletes the remote branch.
3. Look at the worktree list, the branches and `./stand budget`. Report what stays and why.
