# Testing strategy

Write a failing behaviour test first for a new feature or bug fix. Confirm the expected failure, then implement and rerun.
- Business operations: exercise public operations with synthetic data. For money and rights, check persisted outcomes using a test database.
- External services: use controlled bank, Telegram and mail responses for retries, delays and failures.
- Buyer, author and delegated access: cover permitted and denied actions, including direct links.
- Key journeys: an independent verifier exercises the built application. At launch the owner accepts the authoring journey and the video-to-purchase journey with cross-device continuation.
- Touch, keyboard and focus in the built pages: tests/interface.browser.mjs drives a real browser over the synthetic API of the web tests.
