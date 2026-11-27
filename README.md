# Author Platform

Working title for a public monorepo for configurable creator products. The first release will connect a video, an author’s Telegram bot, a purchase and access to a published lesson.

Start with the [product brief](docs/product/brief.md). Product naming, sign-in, authorization and delivery milestones are design topics for the first project session.

## Agent Kit

The full preset is installed for Codex and Claude Code. The manifest and lock are in `.agents/`. To verify it locally, use Python 3.11+ and a checkout of [Agent Kit](https://github.com/KirillSachkov/agent-kit) at `efa305061e1e2c981e6abb105949748142ebaf54`:

```sh
python3 /path/to/agent-kit/tools/skills.py check --project "$PWD"
```

CI runs the same check. Project instructions are in [AGENTS.md](AGENTS.md).
