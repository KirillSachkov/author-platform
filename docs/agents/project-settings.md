# Project settings

How a change travels from the owner's words to the live site. The skills hold the craft of each step; this file holds their order and what this project decides. Where they differ, this file wins.

## The owner's words

| Words | Where the work ends |
| --- | --- |
| «Сделай …», the default | Merged into main, Harness on main green |
| «Сделай и выпусти», «выпусти» | On the live site, checked there |
| «Сначала покажи» | After step 7, the PR still a draft: [waiting for the owner](#waiting-for-the-owner) |
| «Проверять не нужно» | As the words above say, without asking the owner to look. Every step below still runs |
| «Обсудим», «спланируй» | An answer. A spec or tickets when the owner asks for them. No code |

Several assignments make a queue: finish one, then take the next. While one waits for the owner, go on with another.

## Pipeline

One agent leads the task from start to end and writes all the code. A subagent starts with a fresh context, judges, returns its findings and changes nothing. It appears only where the author's eye is blind: review, verify, owner gate. [The route](#routes) says which steps a small change skips.

1. **Task.** Take the Issue or file it: an assignment to build is the owner's word for that. Its body has the heading «Что должно работать»: three to seven results, each one a user can see or repeat. Settle what the brief, the ADRs and the code answer; ask the rest in one message, each question with your recommendation. Show the list in the chat, set `in-progress`, go on.
2. **Build.** `implement` with `tdd` in a task worktree from fresh `origin/main`. The seams of [testing.md](testing.md) are the agreed ones. Checks: `npm run check`, `npm run build`, unit tests, the stand test of the changed operation. They are the full suite `implement` asks for; its closing `code-review` is step 4. A migration must suit the previous release: [the rule](../design/deploy.md#правило-для-миграций).
3. **Look.** Open the changed place on a light stand and walk its main path once. A broken button found here costs a minute, at step 6 a whole round.
4. **Review.** `code-review` against `origin/main` with this Issue as the spec: two subagents, Standards and Spec. Fix what holds, answer what does not; after fixes one reviewer reads the difference since the reviewed commit. Then push once, open the PR with `deliver` and `pr`, and [record](#records) the review for the pushed SHA. «Сначала покажи» → open it with `--draft`: that is what holds the merge.
5. **Harness.** Wait for green on the last commit. Meanwhile bring the stand to that commit.
6. **Verify**, when the change reaches the running application: `land.py check` says so. One subagent follows `.agents/skills/verify-author-platform/SKILL.md` of the worktree on the green commit. Give it the Issue, the SHA and the worktree, and touch nothing there until it returns. Your own account of the change stays with you.
7. **Owner gate.** One subagent runs `owner-gate` with [our conditions](owner-gate.md). Write its status and reason into the PR's Details. "Decision required" → `gh pr ready --undo`, then [wait for the owner](#waiting-for-the-owner).
8. **Merge.** `python3 tools/checks/land.py merge`. It refuses a commit without a green Harness and the [records](#records). Then see Harness on main turn green; a red main is fixed or reverted before anything else. A cancelled run was replaced by a newer commit's: follow that one.
9. **Release**, when the owner's words include it: [below](#release).
10. **Finish.** [Clean up](#clean-up) and report: what works now, what was checked, where to look, what was not checked. A mistake that cost a round → `retro`: its candidates end the report, and the owner chooses which to build.

### After a failure

This replaces the "stop" in `deliver`. Fix every finding in one pass, run the affected tests, push. Review the difference since the last reviewed commit, wait for Harness, verify the failed items and what the fix touches. BLOCKED: remove the cause and verify again; a busy slot is a wait, not a failure. When the same step fails a third time, stop: set `waiting` and tell the owner what was tried and what you recommend.

### Waiting for the owner

Set `waiting` and send the PR link with up to four pictures. When the next task needs the slot, run `./stand stop --light` here; `up --light` brings this stand back with its data. After «вливай»: `gh pr ready`, then step 8. A clean merge of main into the branch needs no second «вливай».

### Large work

Work that does not fit one session goes through `to-spec` and `to-tickets` first. The assignment is also the approval they ask for: publish the breakdown you would recommend, show it in the chat and start the first ticket. Ask only what the [owner gate](owner-gate.md) would call "Decision required".

The spec becomes the body of the Issue from step 1, which stays `in-progress`. Its tickets are sub-issues, with «Что должно работать» in place of "Acceptance criteria". Take them one after another, blockers first, each through steps 2–8 from its own text and the spec. After the last one verify the spec's own list on main, release if told to, and close the parent with the result.

`implement-spec` starts several implementers at once: only when the owner asks for that.

### Records

GitHub cannot see a review or a verification, so each leaves a record on the exact commit it judged:

```sh
python3 tools/checks/land.py record review <SHA> "Два ревьюера, 3 замечания исправлены"
python3 tools/checks/land.py record verify <SHA> "PASS, 6 пунктов"    # --failed for FAIL
python3 tools/checks/land.py check    # what this PR still needs
```

A new commit starts without records. Repeat the text with «перенесено с <SHA>» when the new commit only merged main without conflicts and both sides left each other's behaviour alone. A change of the application that no user can notice is recorded as «не нужна: <причина>».

## Routes

Choose by the whole diff and name the route in the PR. In doubt take the full one.

| Route | Change | Steps |
| --- | --- | --- |
| Documents | Markdown that people read: designs, research, runbooks | Read the diff yourself, open the PR, Harness checks the links, merge. No `tdd`, stand, subagents or records |
| Layout | Spacing, size, colour, order, wording and responsive behaviour in `apps/web` | One subagent after Harness replaces steps 4, 6 and 7: it reads the diff and looks at the changed screens on the stand at 390 and 1280 px. Record its result as `review` and as `verify` |
| Full | Everything else | All |

Always full, however small: money, prices, offers and legal wording; sign-in, sessions, roles and who sees what; personal data, stored data and migrations; contracts, bot delivery, CI, releases and the stand; agent instructions and skills.

Harness chooses its jobs by changed paths in `tools/checks/scope.py`. When a new path touches storage or delivery, extend it there.

## Evidence

The verifier's pictures and report lie in `.evidence/`, outside Git: a commit would restart Harness. Attach up to four pictures with `gh pr edit --attach` and put the table of results into the PR body. They become public, so synthetic data only.

## Merge authority

A change inside the assignment merges without another word from the owner. What needs one is in the [owner gate](owner-gate.md). Gather the owner's remarks about one screen into one PR. For stacked PRs land the prerequisite first; after a new base close and open the PR, because Harness and the records of the old one do not count.

## Release

Needs the owner's word for this release. [How it works](../design/deploy.md).

1. Take the newest main commit that contains yours and has a green Harness: `<SHA>` below.
2. `python3 tools/deploy.py plan <SHA>`. It names something a migration removes or renames → ask the owner and wait. It refuses → remove the cause if it is yours, otherwise report. The release carries every commit it lists: name them in the report.
3. Run `python3 tools/checks/live.py $(git rev-parse <the short SHA that status shows as current>)`: what fails already is not this release's fault, so settle it first. Then `python3 tools/deploy.py apply <SHA>`. It ends with an error → `python3 tools/deploy.py status`, follow what `apply` printed and report. «Работает прежняя версия» or «работает прежняя» in its output means the return is done: `rollback` would go one release too far. Run `rollback` only when `apply` itself names it.
4. After a successful `apply` run `python3 tools/checks/live.py <SHA>` and open the changed place on the live site as a guest. Real accounts and payments are the owner's. An error on a page that worked before → see that `status` names `<SHA>` as current, then `python3 tools/deploy.py rollback` once and report. When the plan named a removal, ask first: the images return, the database does not. A text changed on purpose → correct `PAGES` in `live.py` or the private `live-check.json` instead.

## Clean up

After the merge, from the primary checkout. Remove only what this task made and what is idle.

1. In the task worktree close your browser session and run `./stand finish`. It removes this worktree's stands and their data. Keep a stand the owner asked to keep.
2. Confirm that main contains the branch head, then remove the worktree with the tool that made it, delete the local branch and prune. GitHub deletes the remote branch.
3. Look at the worktree list, the branches and `./stand budget`. Report what stays and why.
