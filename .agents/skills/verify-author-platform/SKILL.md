---
name: verify-author-platform
description: Verify the running Author Platform web, API, PostgreSQL, bot and worker on an exact revision and collect evidence before delivery.
---

# Verify Author Platform

## Launch

Use a clean, disposable task worktree, Git, Python 3.11+, Docker Engine with Compose v2+ on Linux or macOS. From the repository root run `./stand status`. If another worktree owns the stand, wait for its release. If it was already running for the owner, preserve it during cleanup. Run `./stand up` (through the machine's heavy-check wrapper where configured). It builds the committed snapshot, migrates PostgreSQL, opens one random loopback port and returns a single JSON object after all five services pass health checks. No provider accounts are needed.

## Doctor

Run `./stand status`. Require `owned: true`, `health: ready`, the expected worktree and owner, and a full revision matching `git rev-parse HEAD`. Compare the revision in the page as well. Record the URL and project. Repeating `./stand up` must return the same URL and project. A busy slot is a reason to wait. A failed migration means the run failed.

## Drive and evidence

From the repo root run:

```sh
proof=".evidence/stand-$(git rev-parse HEAD)"
mkdir -p "$proof"
python3 tests/stand-smoke.py --evidence "$proof"
```

The smoke opens the visitor's home page, fetches its public API through the web process, compares the seeded lesson and revision, and checks runtime health. It saves the HTML, API JSON and a sanitized status. Open the status URL in a task-owned browser session, confirm the heading «Пробный урок» and the revision, then capture the screen in the same evidence directory. Use the project's configured browser on managed machines. Never capture the lease file or container environment: these contain ephemeral database credentials. Bot and worker readiness use the API, with no external Telegram traffic.

## Report

Write `report.md` beside the evidence in Russian. Include verdict (PASS, PASS+NOTES, FAIL or BLOCKED), exact commit, date, expected and observed results of each scenario, links to relative evidence files, provider mode and owner acceptance status. A checked-out source or closed ticket cannot establish a verdict. For a PR, attach the sanitized artifacts or link an Actions artifact from the tested job. Preserve them when cleaning up.

## Cleanup

Close your own browser session. If you created an isolated verification stand in this worktree, run `./stand clean` to delete its containers, network, synthetic volume, application image tags and snapshots. `./stand status` should report stopped. If testing an already running owner stand, leave it up. Use `./stand stop` to preserve data for a later restart. Check that the evidence directory and report still exist after cleanup.
