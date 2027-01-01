// Runs once at the end of `npm run build` and prepares everything a browser downloads:
// small modules, joined styles, fonts and their compressed copies.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build, transformSync } from "esbuild";
import type { Asset } from "./assets.js";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const target = here("../../browser/");
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });

const manifest: Record<string, Asset> = {};
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("base64url");
function store(
  route: string,
  type: string,
  bytes: Buffer,
  extra: Partial<Asset> = {},
) {
  const file = route.slice(1).replaceAll("/", "-");
  writeFileSync(target + file, bytes);
  // A font is compressed already.
  const packed = !type.startsWith("font/");
  if (packed) {
    writeFileSync(
      target + file + ".br",
      brotliCompressSync(bytes, {
        params: { [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length },
      }),
    );
    writeFileSync(target + file + ".gz", gzipSync(bytes, { level: 9 }));
  }
  manifest[route] = { file, type, packed, version: digest(bytes), ...extra };
}
const version = (route: string) => route + "?v=" + manifest[route]!.version;

const entries = {
  "club-library": "club-library-client",
  "club-library-editor": "club-library-editor-client",
  "resource-editor": "resource-editor-client",
  resources: "resources-client",
  tools: "tool-client",
  "local-roles": "local-roles-client",
  crm: "crm-client",
  support: "support-client",
  community: "community-client",
  funnels: "funnels-client",
  "club-guides": "club-guides-client",
  club: "club-client",
  commerce: "commerce-client",
  "personal-links": "personal-links-client",
  live: "live-client",
  home: "home-client",
  edit: "edit-client",
  programmes: "programmes-client",
  "video-client": "video-client",
  materials: "materials-client",
  delivery: "delivery-client",
  reader: "reader-client",
  knowledge: "knowledge-client",
  learning: "learning-client",
  "learning-sign-in": "learning-sign-in",
  "navigation-prototype": "navigation-prototype",
  cabinet: "cabinet-client",
  account: "account-client",
  delegation: "delegation-client",
};
// Validation messages in fifty languages were most of the script of a lesson.
// Zod itself loads English; nothing here asks for another one.
const oneLanguage = {
  name: "one-language",
  setup(bundler: import("esbuild").PluginBuild) {
    bundler.onLoad({ filter: /zod[\\/]v4[\\/]locales[\\/]index\.js$/ }, () => ({
      contents: 'export { default as en } from "./en.js";',
    }));
  },
};
// Splitting keeps one copy of a shared module on a page. Several of them hold state or
// listen to the document, so a second copy would act twice.
const { outputFiles, metafile } = await build({
  entryPoints: Object.fromEntries(
    Object.entries(entries).map(([name, file]) => [name, here(`${file}.js`)]),
  ),
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  write: false,
  metafile: true,
  outdir: target,
  chunkNames: "chunk-[hash]",
  plugins: [oneLanguage],
});
const parts = new Map(
  Object.entries(metafile.outputs).map(([path, output]) => [
    "/" + basename(path),
    output.imports
      .filter((part) => part.kind === "import-statement" && !part.external)
      .map((part) => "/" + basename(part.path)),
  ]),
);
const needs = (route: string, seen = new Set<string>()) => {
  for (const part of parts.get(route) ?? [])
    if (!seen.has(part)) needs(part, seen.add(part));
  return [...seen];
};
const script = "text/javascript; charset=utf-8";
for (const { path, contents } of outputFiles) {
  const route = "/" + basename(path);
  store(route, script, Buffer.from(contents), { parts: needs(route) });
}
// It runs before the first paint and therefore cannot be a module.
store(
  "/cabinet-theme.js",
  script,
  Buffer.from(
    ["cabinet-theme.js", "early-press.js", "page-transition.js"]
      .map(
        (file) =>
          transformSync(readFileSync(here(file), "utf8"), {
            format: "iife",
            minify: true,
          }).code,
      )
      .join(""),
  ),
);

const asset = (name: string) => readFileSync(here("assets/" + name));
const memberClient = await build({
  entryPoints: [here("../mcp/club.js")],
  platform: "node",
  target: "node22",
  format: "esm",
  bundle: true,
  minify: true,
  write: false,
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
function downloadable(path: string, bytes: Buffer) {
  store(path, "application/octet-stream", bytes);
  store(
    path + ".sha256",
    "text/plain; charset=utf-8",
    Buffer.from(createHash("sha256").update(bytes).digest("hex") + "\n"),
  );
}
downloadable("/club-client.py", asset("club-client.py"));
downloadable(
  "/club-mcp.mjs",
  Buffer.from(memberClient.outputFiles[0]!.contents),
);
for (const name of [
  "manrope",
  "manrope-rest",
  "jetbrains-mono",
  "jetbrains-mono-rest",
])
  store(`/fonts/${name}.woff2`, "font/woff2", asset(name + ".woff2"));
function style(route: string, ...names: string[]) {
  const text = Buffer.concat(names.map(asset))
    .toString("utf8")
    .replace(/\/fonts\/[a-z-]+\.woff2/g, version);
  // Only the spaces and comments go: rules keep their order and wording.
  const { code } = transformSync(text, {
    loader: "css",
    minifyWhitespace: true,
  });
  store(route, "text/css; charset=utf-8", Buffer.from(code));
}
style(
  "/cabinet.css",
  "fonts.css",
  "scale.css",
  "page-transition.css",
  "design/learner.css",
  "cabinet.css",
  "buyer.css",
  "checkout.css",
  "edit-preview.css",
  "top.css",
  "local-roles.css",
  "mist.css",
  "navigation-prototype.css",
  "overview.css",
  "shell.css",
  "frame.css",
  "course.css",
  "cards.css",
  "sessions.css",
  "home.css",
  "club-window.css",
  "material.css",
  "resources.css",
  "club-library.css",
  "resource-overview.css",
  "tools.css",
  "safe-area.css",
  "scrollbar.css",
);
style(
  "/author.css",
  "fonts.css",
  "scale.css",
  "page-transition.css",
  "design/author.css",
  "author.css",
  "edit.css",
  "admin.css",
  "local-roles.css",
  "mist.css",
  "crm.css",
  "club-library.css",
  "resource-overview.css",
  "safe-area.css",
  "scrollbar.css",
);
writeFileSync(target + "manifest.json", JSON.stringify(manifest));
