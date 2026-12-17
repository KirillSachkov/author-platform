import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const registry = JSON.parse(
  readFileSync("docs/design/author-operations.json", "utf8"),
);
const client = new Client({ name: "author-inventory", version: "1" });
let tools;
try {
  await client.connect(new StdioClientTransport({ command: "./author-mcp" }));
  ({ tools } = await client.listTools());
} finally {
  await client.close();
}

function expand(prefix, node) {
  const commands = node?.oneOf ?? node?.anyOf;
  if (!commands?.length) throw new Error("Неизвестная схема " + prefix);
  return commands.flatMap(({ properties }) => {
    const { action, command } = properties;
    const names = action.const ? [action.const] : action.enum;
    return names.flatMap((name) =>
      command ? expand(prefix + "." + name, command) : [prefix + "." + name],
    );
  });
}
const actions = tools
  .flatMap((tool) => {
    const { properties } = tool.inputSchema;
    if (tool.name === "author_context" && !Object.keys(properties).length)
      return [tool.name];
    return expand(tool.name, properties.command);
  })
  .sort();
const expected = new Set(Object.values(registry.routes).flat());
const inventory = new Set(actions);
const missing = [...expected].filter((item) => !inventory.has(item)).sort();
const unknown = [...inventory].filter((item) => !expected.has(item)).sort();
const routes = Object.keys(registry.routes);
const files = ["apps/web", "packages/contracts"].flatMap((dir) =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => dir + "/" + name),
);
const found = new Set();
const browserActions = new Set();
for (const file of files) {
  const source = readFileSync(file, "utf8");
  for (const [full] of source.matchAll(
    /(?<![\w/])\/author(?:\/[a-z][a-z-]*)*(?![\w.-])/g,
  ))
    found.add(full);
  if (
    !/^apps\/web\/(admin|author|announce|funnel|guide|event|live|message|material|programme|support|club-|workshop)/.test(
      file,
    )
  )
    continue;
  for (const [, action] of source.matchAll(/\baction:\s*"([a-zA-Z_]+)"/g))
    browserActions.add(action);
}
const missingRoutes = [...found]
  .filter((path) => !routes.includes(path))
  .sort();
const missingCommands = [...browserActions]
  .filter((action) => !actions.some((item) => item.split(".").includes(action)))
  .sort();
const gaps = { missing, unknown, missingRoutes, missingCommands };
const passed = Object.values(gaps).every((list) => list.length === 0);
const out = process.argv[2] ?? ".evidence/author-operations.json";
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify(
    {
      revision: execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
      passed,
      tools: tools.map((t) => t.name).sort(),
      actions,
      routes: registry.routes,
      other: registry.other,
      gaps,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  JSON.stringify({
    passed,
    tools: tools.length,
    operations: actions.length,
    routes: routes.length,
    gaps,
  }),
);
if (!passed) process.exitCode = 1;
