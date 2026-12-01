// Opens a design board in its own runtime with the product's fonts.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../../", import.meta.url).pathname;
const fonts = `<style>@font-face{font-family:Manrope;src:url("/manrope.ttf");font-weight:200 800;font-display:block}@font-face{font-family:"JetBrains Mono";src:url("/jetbrains-mono.ttf");font-weight:100 800;font-display:block}</style>`;
const boards = new Map();
async function board(name) {
  if (!boards.has(name)) {
    const file = join(tmpdir(), `design-${process.pid}-${name}.html`);
    execFileSync("python3", [
      join(root, "design/tools/qa/build.py"),
      join(root, `design/canvas/project/${name}.dc.html`),
      file,
    ]);
    const html = await readFile(file, "utf8");
    boards.set(
      name,
      html.replace(/<link rel="stylesheet"[^>]*fonts\.googleapis[^>]*>/, fonts),
    );
  }
  return boards.get(name);
}
const origin = "http://design.test";
export async function openReference(context, item) {
  const page = await context.newPage();
  let html = await board(item.board);
  for (const [from, to] of item.text ?? []) html = html.replaceAll(from, to);
  await page.route(origin + "/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith(".ttf"))
      return route.fulfill({
        contentType: "font/ttf",
        body: await readFile(join(root, "apps/web/assets", path)),
      });
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: html,
    });
  });
  await page.goto(origin + "/", { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  return page;
}
export async function prepareReference(page, item, fixture, theme) {
  const { width } = page.viewportSize();
  return page.evaluate(
    async ({ source, width, theme, data }) => {
      const prepare = new Function("return " + source)();
      return (await prepare({ width, theme, data })) ?? null;
    },
    {
      source: item.prepare.toString(),
      width,
      theme,
      data: { ...fixture, ...item.data },
    },
  );
}
