# Testing strategy

Write a failing behaviour test first for a new feature or bug fix. Confirm the expected failure, then implement and rerun.
- Business operations: exercise public operations with synthetic data. For money and rights, check persisted outcomes using a test database.
- External services: use controlled bank, Telegram and mail responses for retries, delays and failures.
- Buyer, author and delegated access: cover permitted and denied actions, including direct links.
- Key journeys: an independent verifier exercises the built application. At launch the owner accepts the authoring journey and the video-to-purchase journey with cross-device continuation.
- Touch, keyboard and focus in the built pages: tests/interface.browser.mjs drives a real browser over the synthetic API of the web tests.
- Appearance of the main screens: tests/screens.browser.mjs shoots them before and after a change. A reviewer judges the difference. Add a screen there when a new one becomes a main destination.
- Production deployment: tests/deploy-contract.py covers the refusals, tests/deploy-stand.py rehearses the release, its failures and the rollback on a disposable installation.
- Choice of checks for a pull request: tests/test_check_scope.py.
- Links in Markdown: tools/checks/links.py.

Test an operation on the stand when PostgreSQL, a queue or a second process decides the
result. Otherwise use a unit test. Keep one test for one risk.
