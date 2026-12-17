import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { authorCall } from "../../dist/packages/contracts/author-api.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const registry = JSON.parse(
  readFileSync("docs/design/author-operations.json", "utf8"),
);
async function list(args) {
  const client = new Client({ name: "author-inventory", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({ command: "./author-mcp", args }),
    );
    const { tools, nextCursor } = await client.listTools();
    if (nextCursor) throw new Error("Неполный список инструментов");
    return tools.sort((a, b) => a.name.localeCompare(b.name));
  } finally {
    await client.close();
  }
}
const tools = await list([]);
const differentClients = [];
for (const profile of ["test", "live"]) {
  const metadata = await list(["serve", profile]);
  if (!isDeepStrictEqual(metadata, tools)) differentClients.push(profile);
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
const schema = z.toJSONSchema(authorCall, {
  io: "input",
  unrepresentable: "any",
});
const api = schema.oneOf
  .flatMap(({ properties: { tool, command } }) =>
    command ? expand(tool.const, command) : [tool.const],
  )
  .sort();
const expected = new Set(Object.values(registry.routes).flat());
const inventory = new Set(actions);
const missing = [...expected].filter((item) => !inventory.has(item)).sort();
const unknown = [...inventory].filter((item) => !expected.has(item)).sort();
const missingInApi = actions.filter((name) => !api.includes(name));
const missingInMcp = api.filter((name) => !inventory.has(name));
const duplicate = actions.filter((name, i) => actions.indexOf(name) !== i);
const routes = Object.keys(registry.routes);

// Bind button commands to their actual controller. A new "publish" method in
// one family must not pass because a different family happens to have one.
function browserFamily(file, action) {
  const source = file.split("/").pop();
  switch (source) {
    case "admin-content-page.ts":
    case "programmes-page.ts":
    case "club-client.ts":
    case "club-guides-client.ts":
      return "club";
    case "admin-sales-page.ts":
    case "support-client.ts":
    case "support-page.ts":
      return "support";
    case "admin-page.ts":
    case "authoring.ts":
    case "programmes-client.ts":
    case "live-client.ts":
      return "programme";
    case "funnels-client.ts":
    case "messages-client.ts":
    case "message-composer.ts":
      return "funnel";
    case "materials-client.ts":
      return ["list", "categorize", "save"].includes(action)
        ? "club"
        : "material_draft";
    case "materials-page.ts":
      return action === "list" ? "club" : "material_draft";
    case "video-client.ts":
    case "annotation-editor.ts":
      return "material_draft";
    case "delegation-client.ts":
      if (["register", "revoke"].includes(action)) return null;
  }
  return "unclassified";
}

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
  if (!file.startsWith("apps/web/")) continue;
  for (const [, action] of source.matchAll(
    /\baction:\s*["']([a-zA-Z_]+)["']/g,
  )) {
    const family = browserFamily(file, action);
    if (family) browserActions.add(family + "." + action);
  }
}
const missingRoutes = [...found]
  .filter((path) => !routes.includes(path))
  .sort();
const missingCommands = [...browserActions]
  .filter(
    (name) =>
      !actions.some((item) => item === name || item.startsWith(name + ".")),
  )
  .sort();
const gaps = {
  missing,
  unknown,
  missingRoutes,
  missingCommands,
  missingInApi,
  missingInMcp,
  duplicate,
  differentClients,
};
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
      api,
      browserCommands: [...browserActions].sort(),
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
