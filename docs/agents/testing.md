# Testing strategy

Write a failing behaviour test first for a new feature or a fix, see it fail for the expected reason, then implement.

These seams are agreed; ask the owner only about a new kind of seam:

- **A module's public operation**, as API, worker and bot call it. Unit test, or the stand test when PostgreSQL, a queue or a second process decides the result. For money and rights read the stored outcome.
- **Bank, Telegram, mail, video**: controlled answers for a retry, a delay and a failure.
- **Who may**: the buyer, the author and a delegated agent, permitted and denied, direct links included.
- **A changed interaction**: the one Chromium test that covers it, by name. [How to run](../design/interface.md#как-проверить). A night run repeats the core named in `tests/interface-core.mjs`: renaming a test of the core means renaming it there. The full browser and screenshot sets run only when the owner asks, on the Mac.
- **The installer**: `tests/deploy-contract.py` for refusals, `tests/deploy-stand.py` for the rehearsal.

One test covers one risk. Which tests are worth keeping, removing one, flaky ones: [tests.md](../../.agents/skills/pipeline/tests.md). Locally run what the change touches; Harness runs the rest. A stand test runs as `./stand heavy -- …`, [one at a time](stand.md).
