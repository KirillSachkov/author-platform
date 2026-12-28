---
name: verify-author-platform
description: "Prove on the running Author Platform that a finished change works for its user, and report a verdict with evidence. Use for the verify step, or when asked whether a behaviour works at a revision."
---

# Verify Author Platform

You did not write this change. Find out from the running application whether each promised result holds. You report; the caller fixes.

Your brief names the Issue, the full SHA and the worktree. Work from that worktree's root. On a recheck it also names the failed items: prove those and what the fix touches.

## 1. List what to prove

Write the list before opening the application:

- every line of «Что должно работать» in the Issue;
- the cards in `docs/design/feature-checks/` whose `target` or steps the change reaches. A card gives the role, the steps and the expected result;
- one neighbour: another screen or operation that uses the changed component or rule;
- one refusal: a role or state that must not get the new result.

Done when each user-visible difference in `git diff origin/main...<SHA>` has an item.

## 2. Get the stand

`./stand status --light` must show `owned: true`, `health: ready` and the SHA as `revision`. Otherwise run `./stand up --light` from the clean worktree; it prints the `url`. Another worktree's stand is not yours: wait for the slot.

| The item needs | Before `up` |
| --- | --- |
| Bot, worker or broadcast | The full stand: the same commands without `--light` |
| Buying, renewing, refunds, receipts | `export STAND_BANK_CONFIG_FILE="$(mktemp -d)/bank.env"`, then `python3 tests/commerce-profile.py "$STAND_BANK_CONFIG_FILE"`. For a private Telegram group or channel also `python3 tests/community-profile.py "$STAND_BANK_CONFIG_FILE"` |
| Recorded video | [Video on the stand](../../../docs/design/local-stand.md#загрузка-видео-в-выделенный-проект) |
| Real amounts of content | After `up`: `./stand data load --light`, a copy without personal data |

To reach a state such as a paid order or an expired club, use the stand test of that area, `tests/*-stand.py`: it shows how the state is made through the product's own operations.

## 3. Drive

Act as the user acts: open pages in your own browser session with `agent-browser`, call author operations through the API or MCP. The panel on the page switches «Гость», «Ученик», «Автор»; «Статус» shows the page to buyers in other situations. Mail arrives in the stand's mailbox.

- Go through the whole list, past failures: the caller fixes everything in one pass.
- For each item note what you did, what you expected and what you saw. After an action reload the page or read it as the other role: a success message alone proves nothing.
- A changed screen is seen at 390 and 1280 px wide. Look at the picture you took. Read the browser's console and failed requests.
- What the stand cannot show, such as a real payment or real Telegram, is «не проверено», with the reason.

## 4. Report

Write `.evidence/verify-<SHA>/report.md` in Russian, with the pictures beside it: the verdict, the SHA, a table «Что проверено – Ожидалось – Увидел – Файл», then «Не проверено».

| Verdict | When |
| --- | --- |
| PASS | Every item holds |
| PASS+NOTES | Every item holds, and you saw something else worth an Issue |
| FAIL | An item does not hold. Give the steps that repeat it |
| BLOCKED | The stand or a tool kept you from deciding. Name the cause |

Return the verdict, the table and the path of the report. Use synthetic data only: the pictures go to a public PR. Tokens, cookies and profile files stay out of the evidence.

Close your own browser session. Leave the stand and the evidence for the caller.
