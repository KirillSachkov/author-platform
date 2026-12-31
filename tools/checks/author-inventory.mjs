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
const expected = new Set([
  ...Object.values(registry.routes).flat(),
  ...Object.keys(registry.programmatic),
]);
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
    case "resource-editor-page.ts":
    case "resource-editor-client.ts":
    case "club-client.ts":
    case "club-guides-client.ts":
    case "club-library-editor.ts":
    case "club-library-editor-client.ts":
      return "club";
    case "club-library-page.ts":
      if (["inspect", "list"].includes(action)) return null;
      break;
    case "club-library-client.ts":
      if (["create", "approve", "revoke"].includes(action)) return null;
      break;
    case "admin-sales-page.ts":
      return action === "sales" ? "analytics" : "support";
    case "support-client.ts":
    case "support-page.ts":
      return "support";
    case "admin-page.ts":
    case "authoring.ts":
    case "programmes-client.ts":
    case "live-client.ts":
      return "programme";
    case "crm-overview-page.ts":
    case "crm-club-page.ts":
    case "crm-people.ts":
      return "analytics";
    case "crm-waitlist-page.ts":
      return action === "waitlist" ? "analytics" : "enrollment";
    case "crm-bot-page.ts":
      return action === "list" ? "funnel" : "analytics";
    case "funnels-client.ts":
    case "messages-client.ts":
    case "message-composer.ts":
      return "funnel";
    case "materials-client.ts":
      return ["list", "categorize", "save"].includes(action)
        ? "club"
        : "material_draft";
    case "materials-page.ts":
      return ["list", "resources", "components"].includes(action)
        ? "club"
        : "material_draft";
    case "video-client.ts":
    case "annotation-editor.ts":
      return "material_draft";
    case "delegation-client.ts":
      if (["register", "revoke"].includes(action)) return null;
      break;
    // A person joins or leaves the waitlist here. The author has no such action.
    case "enrollment-page.ts":
    case "enrollment-client.ts":
      return null;
  }
  return "unclassified";
}

// Lessons and independent materials share most editing controls. Only
// lessons can move between modules, only independent materials add to guides.
const editors = [
  "/author/materials/:material",
  "/author/courses/:course/lessons/:material",
];
function pagesFor(file, command) {
  const source = file.split("/").pop();
  switch (source) {
    case "materials-client.ts":
    case "materials-page.ts":
    case "annotation-editor.ts":
    case "video-client.ts":
      if (["material_draft.create", "material_draft.search"].includes(command))
        return ["/author/materials"];
      if (command === "club.save") return [editors[0]];
      return editors;
    case "admin-content-page.ts":
      return ["/author/materials"];
    case "admin-page.ts":
      return ["/author/materials"];
    case "crm-overview-page.ts":
      return ["/author"];
    case "crm-club-page.ts":
      return command === "analytics.learning"
        ? ["/author/learning"]
        : ["/author/members"];
    case "crm-waitlist-page.ts":
      return ["/author/waitlist"];
    case "crm-people.ts":
      return [
        "/author/people",
        "/author/members",
        "/author/bot/people",
        "/author/bot/funnels",
      ];
    case "crm-bot-page.ts":
      if (command === "analytics.source") return ["/author/bot/funnels"];
      if (command === "funnel.list")
        return ["/author/bot/funnels", "/author/bot/mail"];
      return ["/author/bot", "/author/bot/funnels", "/author/bot/mail"];
    case "authoring.ts":
    case "programmes-page.ts":
      return ["/author/courses/:course"];
    case "admin-sales-page.ts":
      return ["/author/payments"];
    case "club-library-editor.ts":
    case "club-library-editor-client.ts":
      return ["/author/club-library"];
    case "resource-editor-page.ts":
    case "resource-editor-client.ts":
      return ["/author/resources"];
    case "club-client.ts":
      return ["/author/club"];
    case "club-guides-client.ts":
      return [
        command === "club.create" ? "/author/guides" : "/author/guides/:guide",
      ];
    case "messages-client.ts":
    case "message-composer.ts":
    case "funnels-client.ts":
      return ["/author/funnels"];
    case "support-page.ts":
    case "support-client.ts":
      if (command === "support.preferences") return ["/author/settings"];
      if (command === "support.student")
        return ["/author/support/students/:account"];
      if (command === "support.list") return ["/author/support/orders"];
      if (command === "support.students")
        return [
          "/author/support",
          "/author/support/students",
          "/author/support/students/:account",
        ];
      if (
        [
          "support.previewGrant",
          "support.applyGrant",
          "support.remind",
          "support.revoke",
          "support.recover",
        ].includes(command)
      )
        return ["/author/support/students/:account", "/author/support/:order"];
      return ["/author/support/:order"];
    case "live-client.ts":
      return ["/author/live"];
    case "programmes-client.ts":
      if (
        command === "programme.announce" ||
        command === "programme.pinAnnouncement" ||
        command === "programme.reviewAnnouncement"
      )
        return ["/author/announcements/new"];
      if (command === "programme.read" || command === "programme.save")
        return ["/author/courses/:course", editors[1]];
      if (command === "programme.create")
        return ["/author/materials", "/author/courses"];
      if (
        ["programme.publishLessons", "programme.syncVideoPrivacy"].includes(
          command,
        )
      )
        return ["/author/courses/:course", ...editors];
      return ["/author/courses/:course"];
    default:
      return ["unclassified:" + source];
  }
}
const pairs = new Map();
function pair(page, command) {
  const list = pairs.get(page) ?? new Set();
  list.add(command);
  pairs.set(page, list);
}
for (const page of editors) pair(page, "attachments.material");
pair("/author/funnels", "attachments.message");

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
  // Include actions selected through data attributes and read-only HTTP
  // views. Literal action fields alone miss these controller paths.
  function register(command) {
    browserActions.add(command);
    for (const page of pagesFor("support-client.ts", command))
      pair(page, command);
  }
  if (file === "apps/web/club-library-editor.ts") {
    const toggle = source.match(
      /data-action="\$\{current \? "([a-zA-Z_]+)" : "([a-zA-Z_]+)"\}"/,
    );
    if (!toggle) throw new Error("Не найден выбор действия с версией");
    for (const action of toggle.slice(1)) {
      const command = "club." + action;
      browserActions.add(command);
      for (const page of pagesFor(file, command)) pair(page, command);
    }
  }
  if (file === "apps/web/support-page.ts") {
    const chooser = source.match(
      /data-list="\$\{students \? "([a-z]+)" : "([a-z]+)"\}"/,
    );
    if (!chooser) throw new Error("Не найден выбор раздела поддержки");
    for (const action of chooser.slice(1)) register("support." + action);
  }
  if (file === "apps/web/student-panel.ts") {
    for (const [, action] of source.matchAll(
      /actionForm\(\s*account,\s*"([a-z]+)"/g,
    ))
      register("support." + action);
  }
  if (
    file === "apps/web/admin-content-page.ts" &&
    source.includes("readLibrary(cookie)")
  )
    pair("/author/materials", "material_draft.library");
  if (
    file === "apps/web/club-guides-page.ts" &&
    source.includes("readLibrary(cookie)")
  )
    pair("/author/guides/:guide", "material_draft.library");
  if (file === "apps/web/club-page.ts" && source.includes("courses/club"))
    pair("/author/club", "club.contents");
  if (
    file === "apps/web/authoring.ts" &&
    source.includes("courses?published=1")
  )
    pair("/author/announcements/new", "programme.published");
  if (file === "apps/web/author-live-page.ts") {
    const schedule = source.indexOf("function schedule(");
    const manage = source.indexOf("function manage(");
    if (schedule < 0 || manage <= schedule)
      throw new Error("Не найдены формы эфиров");
    for (const match of source.matchAll(/data-live=["']([a-zA-Z_]+)["']/g)) {
      const name =
        match[1] === "reminder"
          ? "settings.reminder"
          : "programme.live." + match[1];
      browserActions.add(name);
      // recordForm appears on both the schedule and the session detail.
      if (match.index < manage) pair("/author/live", name);
      if (match.index < schedule || match.index >= manage)
        pair("/author/live/:event", name);
    }
  }
  for (const [, action] of source.matchAll(
    /\baction:\s*["']([a-zA-Z_]+)["']/g,
  )) {
    const family = browserFamily(file, action);
    if (family) {
      const command = family + "." + action;
      browserActions.add(command);
      for (const page of pagesFor(file, command)) pair(page, command);
    }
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
const missingOnPage = [];
for (const [page, list] of pairs) {
  for (const name of list)
    if (
      !registry.routes[page]?.some(
        (item) => item === name || item.startsWith(name + "."),
      )
    )
      missingOnPage.push({ page, name });
}
const extraOnPage = [];
for (const name of registry.routes["/author/club-library"] ?? [])
  if (!pairs.get("/author/club-library")?.has(name))
    extraOnPage.push({ page: "/author/club-library", name });
for (const page of routes.filter((page) => page.startsWith("/author/support")))
  for (const name of registry.routes[page]) {
    if (name.startsWith("support.") && !pairs.get(page)?.has(name))
      extraOnPage.push({ page, name });
  }
for (const page of editors)
  for (const name of registry.routes[page]) {
    if (
      ["programme.read", "programme.save", "club.save"].includes(name) &&
      !pairs.get(page).has(name)
    )
      extraOnPage.push({ page, name });
  }
const gaps = {
  extraOnPage,
  missingOnPage,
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
      browserPages: Object.fromEntries(
        [...pairs].map(([page, list]) => [page, [...list].sort()]),
      ),
      routes: registry.routes,
      programmatic: registry.programmatic,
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
