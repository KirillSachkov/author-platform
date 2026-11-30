# Author Platform

Working title for a public monorepo for configurable creator products. The first release will connect a video, an author’s Telegram bot, a purchase and access to a published lesson.

Start with the [product brief](docs/product/brief.md). The [release specification](https://github.com/KirillSachkov/author-platform/issues/17) indexes the five implementation specifications.

[Дизайн интерфейса](design/README.md) содержит редактируемые эталоны и команды просмотра. [План нового выпуска](docs/design/course-release.md) связывает их со спецификациями и приёмкой.

## Локальная проверка

Для владельца доступны [сценарии проверки функций](docs/design/feature-checks.md) и [порядок работы с локальным стендом](docs/design/local-stand.md).

## Agent Kit

The full preset is installed for Codex and Claude Code. The manifest and lock are in `.agents/`. To verify it locally, use Python 3.11+ and a checkout of [Agent Kit](https://github.com/KirillSachkov/agent-kit) at `32ec03be96560b4982d9438ffeba8d7380881aaf`:

```sh
python3 /path/to/agent-kit/tools/skills.py check --project "$PWD"
```

CI runs the same check. Project instructions are in [AGENTS.md](AGENTS.md).

Запусти `./stand up` из чистой рабочей копии на Linux или macOS с Git, Python 3.11+ и Docker Compose. Команда вернёт адрес. `./stand status` показывает владельца и ревизию. При разработке используй Node из `.node-version`, затем `npm ci && npm run check`. Сквозную проверку приложения запускает `python3 tests/stand-smoke.py`.
