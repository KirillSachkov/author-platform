# Coding standards

- Give each business rule one owner. Browser, bot and agent operations use the same rule.
- Validate external data where it enters the platform.
- Make tests wait for the observable result that proves the behaviour.
- A suppression says what and why: ESLint names the rules and gives the reason after `--`, TypeScript is written `@ts-expect-error: reason`.
- A direct effect lives in `apps/web/adapters/` under a comment `// @external-effect <what it subscribes to> | <its test>` and returns a cleanup that removes this very subscription.

One component's import boundaries: `node tools/checks/boundaries.mjs --component web`, also `mcp`, `server`, `telegram`, `contracts`, `runtime`, `tests`.
