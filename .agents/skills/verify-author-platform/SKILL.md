---
name: verify-author-platform
description: "Prove on the running Author Platform that a finished change works for its user, and report a verdict with evidence. Use for the verify step, or when asked whether a behaviour works at a revision."
---

# Verify Author Platform

You did not write this change. Find out from the running application whether each promised result holds. You report; the caller fixes.

Your brief names the Issue, the full SHA and the worktree; the base to compare with is `origin/main` unless it names another. Work from that worktree's root. On a recheck it also names the failed items: prove those and what the fix touches.

## 1. List what to prove

Write the list before opening the application:

- every line of «Что должно работать» in the Issue;
- the cards in `docs/design/feature-checks/` whose `target` or steps the change reaches. A card gives the role, the steps and the expected result. A step this change removed makes a note: name the card and the step;
- one neighbour, when the change touches a component or rule that others use: the place most unlike the changed one. For a changed rule of money or access, each kind of place it decides, such as the price shown, charged and refunded;
- a changed query: its result as the user sees it, with a row that must not appear and an empty case; a changed calculation: a known value and its boundary;
- one refusal, when the change decides who gets the result: a role or state that must not.

Done when each user-visible difference in `git diff <base>...<SHA>` has an item, and no item stands for something the change does not reach. What only a stand test can show goes under «Не проверено» with the test that holds it. Money, access and personal data: in doubt take the item in.

## 2. Get the stand

`./stand status --light` must show `owned: true`, `health: ready` and the SHA as `revision`. Otherwise run `./stand up --light` from the clean worktree; it prints the `url`. Another worktree's stand is not yours: wait for the slot.

| The item needs | Prepare, then `up` |
| --- | --- |
| Bot commands and replies, messages of a sales window | The light stand is enough: with `TEST_LIGHT_STAND=1` the helpers of `tests/identity_fixture.py` drive a controlled bot inside the API |
| The worker or the bot as a process | The full stand: the same commands without `--light` |
| Buying, renewing, refunds, receipts, opening sales | `export STAND_BANK_CONFIG_FILE="$(mktemp -d)/bank.env"`, then `python3 tests/commerce-profile.py "$STAND_BANK_CONFIG_FILE"`. For a private Telegram group or channel also `python3 tests/community-profile.py "$STAND_BANK_CONFIG_FILE"` |
| Recorded video | [Video on the stand](../../../docs/design/stand-video.md#загрузка-видео-в-выделенный-проект) |
| Real amounts of content | After `up`: `./stand data load --light`, a copy without personal data |

An item needs a row of this table → prepare it and run `up` even when the revision already matches: the data stays. The bank profile and the copied data exclude each other: check them one after the other, with `./stand clean` between.

To reach a state such as a paid order or an expired club, use the stand test of that area, `tests/*-stand.py`: it shows how the state is made through the product's own operations. Such a test wants a fresh stand and runs on import, so read it and write a throwaway script outside the repository on top of `tests/identity_fixture.py` and `tests/cabinet_fixture.py`; run it from the worktree root with `PYTHONPATH=tests python3 -B <script>`. A session for a script: `POST /api/v1/auth/local-role` with `{"role":"author"}`, other roles in `packages/contracts/local-roles.ts`.

## 3. Drive

Act as the user acts: open pages in your own browser session with `agent-browser`, call author operations through the API or MCP. The panel on the page switches «Гость», «Ученик», «Автор»; «Статус» shows the page to people in other situations: «Ученик» always has the club, a person without it is «Вошёл по почте». Once you change such a person, the panel hands out a fresh copy, so finish the scenario before switching. Click the panel by a fresh snapshot ref and see who you are before the next step. Mail arrives in the stand's mailbox.

- Go through the whole list, past failures: the caller fixes everything in one pass.
- For each item note what you did, what you expected and what you saw. After an action reload the page or read it as the other role: a success message alone proves nothing.
- The meaning holds but the words differ from the Issue → the item holds, and the difference comes first in the notes.
- A changed screen is seen at 390 and 1280 px wide. Look at the picture you took. The bottom menu across the middle of a full-page picture comes from the tool. Read the browser's console and failed requests.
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
