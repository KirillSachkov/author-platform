# Issue tracker: GitHub

<!-- tasks: common rules, change them in all projects together -->
A task or an idea is an Issue of this repository. One label says where it stands:

| Label | Meaning |
| --- | --- |
| `idea` | Written down. Not decided yet, or not thought through |
| `todo` | Decided and described: an agent may take it |
| `in-progress` | An agent is at work |
| `waiting` | The owner is needed: to answer, to do something, to look at the result |
| closed | The owner accepted it. Not needed any more: closed as "not planned" |

1. An open Issue has exactly one of these labels; a subtask may go without. Unclear whether it is decided → `idea`.
2. Change the label to `in-progress` first, then start the work.
3. `waiting` comes with a comment: what exactly the owner has to do, with the link.
4. Close after the owner accepted, or at the point this project names below, with the result in a comment.
5. One request is one Issue. Subtasks are made when the owner asks or the process of this project says so.
6. Record what the owner asks to record. What you noticed on the way, name at the end of the answer.

Other labels, like `bug`, say what kind of task it is and stay beside these.
<!-- /tasks -->

- With `define-task`, put one observable result per line under «Что должно работать» for review and verification. Expand the same Issue for a spec.
- During implementation, keep the steps from `plan` on that Issue. Only open a sub-issue under rule 5 for a result managed separately.
- An implementation assignment authorizes creating the Issue if missing. Follow the [project settings](project-settings.md) for when to show, merge and release. A PR closes its Issue on merge. Record any pending release and the merged revision in a comment. A new request after delivery gets a new Issue.

Issues and specs for this repo live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue** with its state, e.g. `gh issue create --label todo --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh issue create --blocked-by <n>,<n> ...` or `gh issue edit <child> --add-blocked-by <blocker>` (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Count open blockers**: `gh api repos/<owner>/<repo>/issues/<n> --jq .issue_dependencies_summary.blocked_by` (open blockers only; 0 means startable). `gh issue view <n> --json blockedBy` also lists closed blockers, so filter it: `--jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Change state** in one edit, e.g. `gh issue edit <number> --remove-label todo --add-label in-progress`. Check the resulting labels.
- **Close**: post the explanation with `gh issue comment <number> --body "..."`, then `gh issue close <number>`, with `--reason "not planned"` when it is not needed. On an already-closed issue, `gh issue close --comment` drops the comment and still exits 0.

Infer the repo from `git remote -v`; `gh` does this automatically when run inside a clone.

File issues only into the user's own repo. Never file into `mattpocock/skills` (the repo these skills come from) unless the user owns it. In a fork, `gh` can default to the upstream parent, so before the first `gh issue create` of a session, check the target with `gh repo view --json nameWithOwner` and confirm it with the user if it is not their repo.

## Wording

Name no person, agent, client or model in a title, heading, body or comment, and add no authorship prefix. Write the role (the owner, the reviewer) or address the reader as "you".

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number>`, then `gh pr view <number> --comments` (off a TTY, `--comments` prints only the comments, not the body), and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Search first. Update the matching Issue or create one if missing.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.
