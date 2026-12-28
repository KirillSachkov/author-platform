# Stand

A stand is the whole product in Docker on `127.0.0.1`, built from the last commit of a clean worktree. The Mac holds one light and one full stand for all sessions.

| Need | Command |
| --- | --- |
| Is there room, who holds the slots | `./stand budget` |
| Web, API, PostgreSQL, mail, a controlled bot. Enough for most work | `./stand up --light` |
| The same with the worker and the bot as processes of their own | `./stand up` |
| Address, revision, health | `./stand status`, `--light` for the light one |
| Follow a new commit, data kept | `up` again. Changed a migration this stand already ran → `clean` first: migrations are remembered by name |
| A stand test, alone on the machine | `./stand heavy -- <command>` |
| Free the slot, keep the data | `./stand stop --light`, or `./stand stop` for the full one |
| Start again with an empty database | `./stand clean --light` or `./stand clean`, then `up` |
| End of the task: this worktree's stands and data | `./stand finish` |

- `owned: true` in `status` means the stand belongs to this worktree. A busy slot belongs to another session: wait, or work on something else. Age does not make it free.
- `TEST_LIGHT_STAND=1` points a stand test at the light one.
- The panel on each page switches «Гость», «Ученик», «Автор». `STAND_PRODUCT_VIEW=1 ./stand up` hides it.
- More about [slots, networks and a copy of real data](../design/local-stand.md), [bank, purchases and support](../design/stand-purchases.md), [video](../design/stand-video.md), [an isolated release and recovery](../design/stand-release.md), [the acceptance scenarios](../design/stand-acceptance.md).
