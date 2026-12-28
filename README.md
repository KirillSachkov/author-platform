# Author Platform

A public monorepo for configurable creator products: it connects a video, an author’s Telegram bot, a purchase and access to a published lesson.

Start with the [product brief](docs/product/brief.md). What is built on what: [platform structure](docs/design/platform-structure.md) and the [decisions](docs/adr).

## Документы

| Область | Где читать |
| --- | --- |
| Интерфейс | [Дизайн и его проверка](docs/design/interface.md) |
| Материалы | [Видео](docs/design/video-materials.md), [клиенты автора и MCP](docs/design/author-clients.md) |
| Бот и продвижение | [Цепочки](docs/design/funnels.md), [путь от ролика до выдачи](docs/design/intake-journey.md), [лента событий](docs/design/event-feed.md) |
| Клуб | [Тарифы и набор](docs/design/club-tariffs.md), [окна продаж](docs/design/club-windows.md), [условия и карта](docs/design/club-terms.md) |
| Оплата | [Личные ссылки на клуб и курсы](docs/design/personal-links.md), [Продамус](docs/design/prodamus.md) |
| Вход и контакты | [Почта](docs/design/email-sign-in.md), [Telegram](docs/design/telegram-sign-in.md), [смена контактов](docs/design/contact-change.md) |
| Работа сайта | [Выпуск](docs/design/deploy.md), [восстановление и оповещения](docs/design/reliability.md), [стенд](docs/design/local-stand.md) |

## Локальная проверка

Для владельца доступны [сценарии проверки функций](docs/design/feature-checks.md) и [порядок работы с локальным стендом](docs/design/local-stand.md).

Запусти `./stand up` из чистой рабочей копии на Linux или macOS с Git, Python 3.11+ и Docker Compose. Команда вернёт адрес. `./stand status` показывает владельца и ревизию. При разработке используй Node из `.node-version`, затем `npm ci && npm run check`. Сквозную проверку приложения запускает `python3 tests/stand-smoke.py`.

## Shared skills

Skills for development, planning and delivery are copies from the owner's skill library, placed in `.agents/skills` by [Skill Library](https://github.com/KirillSachkov/skill-library) and shared by Codex and Claude Code. `.agents/skills.lock.json` records their versions. Each folder carries its license. Change or update a skill through the library. Project instructions are in [AGENTS.md](AGENTS.md).
