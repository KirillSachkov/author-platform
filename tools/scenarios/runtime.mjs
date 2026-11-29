// A single disposable process runs the ordinary product handlers against this run's database.
import { once } from "node:events";
import { glob, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { scenarioEmail } from "../../dist/packages/contracts/scenarios.js";

const root = process.env.SCENARIO_ROOT;
const situation = process.env.SCENARIO_SITUATION;
if (
  !process.send ||
  !/^scenario_[a-f0-9]{32}$/.test(process.env.PGDATABASE) ||
  !root
) {
  throw Error("An isolated scenario database and supervisor are required");
}
process.on("disconnect", () => process.exit(0));
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}
async function migrate(db) {
  await db.query("CREATE TABLE platform_migrations (name text PRIMARY KEY)");
  const files = await Array.fromAsync(
    glob("*/migrations/*.sql", { cwd: "scenario-schema" }),
  );
  if (!files.length) throw Error("Missing scenario schema");
  for (const file of files.sort()) {
    await db.query("BEGIN");
    await db.query(await readFile(join("scenario-schema", file), "utf8"));
    await db.query("INSERT INTO platform_migrations VALUES ($1)", [file]);
    await db.query("COMMIT");
  }
}
async function operation(path, body, cookie = "") {
  const reply = await fetch(process.env.API_URL + "/api/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!reply.ok)
    throw Error("Preparation failed at " + path + " (" + reply.status + ")");
  return reply;
}
async function login(email) {
  await operation("auth/request-code", { email });
  for (const file of await readdir(process.env.SCENARIO_INBOX)) {
    const letter = JSON.parse(
      await readFile(join(process.env.SCENARIO_INBOX, file), "utf8"),
    );
    if (letter.email !== email) continue;
    const code = letter.text.match(/\b\d{6}\b/)[0];
    const reply = await operation("auth/sign-in", { email, code });
    return reply.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
  }
  throw Error("Missing local letter");
}
async function seed(db) {
  if (situation === "telegram") {
    const { processUpdate, delivery } =
      await import("../../dist/apps/telegram/delivery.js");
    const result = await processUpdate({
      update_id: 1,
      message: {
        date: Math.floor(Date.now() / 1000),
        text: "/start",
        from: { id: 1001, is_bot: false },
        chat: { id: 1001, type: "private" },
      },
    });
    if (result?.reply?.kind !== "material") throw Error("Missing bot reply");
    const caption = delivery(result.chat, result.reply).body.get("caption");
    await result.acknowledge("delivered");
    return { start: "/__scenario/message", caption, cookie: "" };
  }
  const authorEmail = "author@example.test";
  const author = await login(authorEmail);
  const { configureAuthor } =
    await import("../../dist/apps/server/modules/identity/index.js");
  await configureAuthor("grant", authorEmail);
  const course = async (action, fields) =>
    (await operation("courses", { action, ...fields }, author)).json();
  const title = "Наблюдение за светом";
  const { id } = await course("create", { title });
  const { materialId } = await course("addLesson", {
    courseId: id,
    version: 1,
    title: "Утренний свет",
    text: "Посмотри, куда падает тень.",
    publish: true,
  });
  await course("addLesson", {
    courseId: id,
    version: 2,
    title: "Вечерний свет",
    text: "Сравни направление света.",
    publish: false,
  });
  await course("publishProgramme", { courseId: id, version: 3 });
  const parts = [{ kind: "course", id, title, days: null }];
  const offer = await (
    await operation("commerce/offers", { title, amount: 12000, parts }, author)
  ).json();
  if (situation === "visit")
    return { start: "/offers/" + offer.id, cookie: "" };
  if (situation === "author")
    return { start: "/courses/" + id, cookie: author };
  const cookie = await login(scenarioEmail);
  const { accountId } = await (
    await operation("account", undefined, cookie)
  ).json();
  const order = randomUUID();
  await db.query(
    "INSERT INTO commerce_orders(id,account_id,email,offer_id,title,amount,currency,parts) SELECT $1,$2,$3,id,title,amount,currency,parts FROM commerce_offers WHERE id=$4",
    [order, accountId, scenarioEmail, offer.id],
  );
  await db.query(
    "INSERT INTO commerce_purchases(order_id,issued,mail_state) VALUES ($1,true,'sent')",
    [order],
  );
  await db.query(
    "INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id) VALUES ($1,$2,'course',$3)",
    [order, accountId, id],
  );
  await operation(
    "courses/" + id + "/lessons/" + materialId + "/progress",
    { visit: true },
    cookie,
  );
  return { start: "/account", cookie };
}

await mkdir(process.env.SCENARIO_INBOX, { recursive: true });
await mkdir(process.env.MATERIAL_OBJECT_ROOT, { recursive: true });
const fresh = process.argv[2] === "create";
const db = new Client();
await db.connect();
if (fresh) await migrate(db);
const { apiServer } = await import("../../dist/apps/server/api.js");
process.env.API_URL = await listen(apiServer);
const { webServer } = await import("../../dist/apps/web/web.js");
const origin = await listen(webServer);
const stateFile = join(root, "fixture.json");
const fixture = fresh
  ? await seed(db)
  : JSON.parse(await readFile(stateFile, "utf8"));
if (fresh) await writeFile(stateFile, JSON.stringify(fixture), { mode: 0o600 });
await db.end();
process.send({ origin, ...fixture });
