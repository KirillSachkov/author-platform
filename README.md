# Author Platform

Working title for a public monorepo for configurable creator products. The first release will connect a video, an author’s Telegram bot, a purchase and access to a published lesson.

Start with the [product brief](docs/product/brief.md). The [release specification](https://github.com/KirillSachkov/author-platform/issues/17) indexes the five implementation specifications.

[Интерфейс](docs/design/interface.md) описывает, где лежит дизайн, как его менять и проверять. [План нового выпуска](docs/design/course-release.md) связывает спецификации с приёмкой.

## Локальная проверка

Для владельца доступны [сценарии проверки функций](docs/design/feature-checks.md) и [порядок работы с локальным стендом](docs/design/local-stand.md).

## Shared skills

Skills for development, planning and delivery are copies from the owner's skill library, placed in `.agents/skills` by [Skill Library](https://github.com/KirillSachkov/skill-library) and shared by Codex and Claude Code. `.agents/skills.lock.json` records their versions. Each folder carries its license. Change or update a skill through the library. Project instructions are in [AGENTS.md](AGENTS.md).

Запусти `./stand up` из чистой рабочей копии на Linux или macOS с Git, Python 3.11+ и Docker Compose. Команда вернёт адрес. `./stand status` показывает владельца и ревизию. При разработке используй Node из `.node-version`, затем `npm ci && npm run check`. Сквозную проверку приложения запускает `python3 tests/stand-smoke.py`.
