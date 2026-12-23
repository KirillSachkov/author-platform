// Shows the pages of this checkout on the data of a running local stand.
// usage: node tools/design-preview.mjs [--project ap-…] [--port 34100]
// A saved file appears after a page reload in a few seconds. The stand itself is not changed.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, readFileSync, watch } from "node:fs";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({
  options: { project: { type: "string" }, port: { type: "string", default: "34100" } },
});
const name = "ap-design-preview";
const docker = (args, env) =>
  execFileSync("docker", args, { encoding: "utf8", env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "inherit"] }).trim();
const remove = () => spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });

let project = values.project;
if (!project)
  try {
    project = JSON.parse(readFileSync(join(userInfo().homedir, ".local/state/author-platform/full.json"), "utf8")).project;
  } catch {
    console.error("Полный стенд не запущен. Подними его командой ./stand up или укажи --project");
    process.exit(1);
  }
const [web] = JSON.parse(docker(["inspect", `${project}-web-1`]));
const network = Object.keys(web.NetworkSettings.Networks)[0];
const environment = Object.fromEntries(
  web.Config.Env.map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]).filter(
    ([key]) => !["PATH", "NODE_VERSION", "YARN_VERSION"].includes(key),
  ),
);

function build() {
  return spawnSync("npm", ["run", "--silent", "build"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] }).status === 0;
}
// The site takes its styles from the bundle, not from the source files.
function bundle() {
  return spawnSync("node", ["dist/apps/web/bundle.js"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] }).status === 0;
}
function start() {
  remove();
  docker(
    ["run", "-d", "--name", name, "--network", network, "-p", `127.0.0.1:${values.port}:8080`,
      // Values stay in the environment, out of the process list.
      ...Object.keys(environment).flatMap((key) => ["-e", key]),
      ...web.Mounts.flatMap((m) => ["-v", `${m.Source}:${m.Destination}:ro`]),
      "-v", `${join(root, "dist")}:/app/dist:ro`, web.Config.Image, ...web.Config.Cmd],
    environment,
  );
}
async function ready() {
  for (let i = 0; i < 40; i++) {
    const reply = await fetch(`http://127.0.0.1:${values.port}/`, { redirect: "manual" }).catch(() => null);
    if (reply && reply.status < 500) return true;
    await new Promise((done) => setTimeout(done, 150));
  }
  console.error(docker(["logs", "--tail", "20", name]));
  return false;
}

if (!build()) process.exit(1);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    remove();
    process.exit(0);
  });
start();
if (!(await ready())) process.exit(1);
console.log(`Предпросмотр на данных стенда ${project}: http://127.0.0.1:${values.port}`);

const changed = new Set();
let timer, busy = false;
async function apply() {
  if (busy || !changed.size) return;
  busy = true;
  const styles = [...changed].every((file) => file.startsWith("apps/web/assets/"));
  changed.clear();
  const began = Date.now();
  if (styles) cpSync(join(root, "apps/web/assets"), join(root, "dist/apps/web/assets"), { recursive: true });
  if (styles ? bundle() : build()) {
    // Pages and assets are read once, at start.
    docker(["restart", "-t", "1", name]);
    if (await ready()) console.log(`Обновлено за ${((Date.now() - began) / 1000).toFixed(1)} с. Перезагрузи страницу`);
  } else console.error("Сборка не прошла, показываю прежнюю версию");
  busy = false;
  apply();
}
for (const folder of ["apps/web", "packages"])
  watch(join(root, folder), { recursive: true }, (_, file) => {
    if (!file || file.endsWith("~")) return;
    changed.add(folder + "/" + file);
    clearTimeout(timer);
    timer = setTimeout(apply, 200);
  });
