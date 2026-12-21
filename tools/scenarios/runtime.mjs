// A single disposable process runs the ordinary product handlers against this run's database.
import { once } from "node:events";
import { acceptedClub } from "./club-agreement.mjs";
import {
  glob,
  mkdir,
  readFile,
  readdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:http";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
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
const clubTerms = JSON.parse(
  await readFile(new URL("./club-terms.json", import.meta.url), "utf8"),
);
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}
async function migrate(db) {
  await db.query(
    "CREATE TABLE IF NOT EXISTS platform_migrations (name text PRIMARY KEY)",
  );
  const files = await Array.fromAsync(
    glob("*/migrations/*.sql", { cwd: "scenario-schema" }),
  );
  if (!files.length) throw Error("Missing scenario schema");
  for (const file of files.sort()) {
    if (
      (await db.query("SELECT FROM platform_migrations WHERE name=$1", [file]))
        .rowCount
    )
      continue;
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
    await unlink(join(process.env.SCENARIO_INBOX, file));
    return reply.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
  }
  throw Error("Missing local letter");
}
async function preparePurchase(cookie, offer) {
  const order = randomUUID();
  let payment;
  const bank = createServer(async (req, res) => {
    if (
      req.headers.authorization !==
      "Bearer " + process.env.TEST_BANK_SECRET
    ) {
      res.writeHead(403).end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString());
    if (req.url === "/create") {
      payment = {
        id: input.id,
        reference: randomUUID(),
        currency: "RUB",
        amount: input.amount,
        state: "paid",
      };
      res.end(
        JSON.stringify({
          reference: payment.reference,
          url: "https://bank.example.test/form",
        }),
      );
    } else if (req.url === "/lookup" && input.id === payment?.id)
      res.end(JSON.stringify(payment));
    else res.writeHead(404).end();
  });
  process.env.CLUB_SALES_AUTHORIZED = "1";
  process.env.TEST_BANK_URL = await listen(bank);
  process.env.TEST_BANK_SECRET = randomBytes(32).toString("hex");
  process.env.COMMERCE_ORIGIN = "http://localhost";
  try {
    await operation("commerce/orders", { id: order, offer }, cookie);
    const {offers} = await (await operation("commerce/offers/"+offer, undefined, cookie)).json();
    const quote = offers[0].purchaseQuote;
    const agreement = offers[0].parts.some((part) => part.kind === "club")
      ? await acceptedClub(operation, cookie, order)
      : {};
    await operation("commerce/attempts", {
      order, connection: "test", ...agreement,
      ...(quote && {purchaseAcceptance:quote.token}),
    }, cookie);
    const body = JSON.stringify(payment);
    const notice = await fetch(
      process.env.API_URL + "/integrations/payments/test",
      {
        method: "POST",
        headers: {
          "x-payment-signature": createHmac(
            "sha256",
            process.env.TEST_BANK_SECRET,
          )
            .update(body)
            .digest("hex"),
        },
        body,
      },
    );
    if (!notice.ok) throw Error("Controlled payment was rejected");
    const { processPurchases } =
      await import("../../dist/apps/server/modules/commerce/index.js");
    await processPurchases();
    await processPurchases();
    const orders = await (
      await operation("commerce/orders", undefined, cookie)
    ).json();
    if (!orders.some((row) => row.id === order && row.paid && row.issued))
      throw Error("Purchase was not issued");
  } finally {
    delete process.env.TEST_BANK_URL;
    delete process.env.TEST_BANK_SECRET;
    bank.closeAllConnections();
    await new Promise((resolve) => bank.close(resolve));
  }
}
async function seed() {
  if (situation === "telegram") {
    process.env.TELEGRAM_ACCOUNT_URL = new URL("/account", origin).href;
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
    if (result?.reply?.kind !== "message") throw Error("Missing bot reply");
    const message = delivery(result.chat, result.reply);
    if (message.method !== "sendMessage") throw Error("Expected invitation");
    const { text: caption, reply_markup } = JSON.parse(message.body);
    const rows = reply_markup?.inline_keyboard;
    if (rows?.length !== 1 || rows[0].length !== 1 ||
        rows[0][0].text !== "Открыть платформу" ||
        rows[0][0].url !== process.env.TELEGRAM_ACCOUNT_URL)
      throw Error("Expected one platform link to this scenario");
    await result.acknowledge("delivered");
    return { start: "/__scenario/message", caption, cookie: "" };
  }
  const authorEmail = "author@example.test";
  const author = await login(authorEmail);
  const { configureAuthor } =
    await import("../../dist/apps/server/modules/identity/index.js");
  await configureAuthor("grant", authorEmail);
  if (["trial", "profiles", "migration"].includes(situation))
    await operation("commerce/club-terms", clubTerms, author);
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
    publish: situation === "trial" || situation === "profiles" || situation === "migration",
  });
  await course("publishProgramme", { courseId: id, version: 3 });
  const parts = [{ kind: "course", id, title, days: null }];
  const offer = await (
    await operation("commerce/offers", { title, amount: 12000, parts }, author)
  ).json();
  const syntheticTerms = JSON.parse(await readFile(new URL("./purchase-terms.json", import.meta.url), "utf8"));
  await operation("commerce/offers/"+offer.id+"/purchase-terms", {
    ...syntheticTerms, terms: {...syntheticTerms.terms, baseAmount:12000, materialsAmount:12000},
  }, author);
  if (situation === "author")
    return { start: "/courses/" + id, cookie: author };
  if (situation === "migration") {
    const { rehearse } = await import("./rehearse-course.mjs");
    const result = await rehearse({
      db,
      author,
      origin,
      login,
      operation,
      preparePurchase,
      editCourse: course,
      courseId: id,
      materialId,
      offer,
    });
    await configureAuthor("revoke", authorEmail);
    await operation("auth/sign-out", {}, author);
    return result;
  }
  if (situation === "profiles" || situation === "trial") {
    const { clubId } = await import("../../dist/packages/contracts/club-id.js");
    const standalone = await course("addLesson", {
      courseId: id,
      version: 4,
      title: "Лист наблюдений",
      text: "Запиши цвет и время наблюдения.",
      publish: true,
    });
    await course("publishProgramme", { courseId: id, version: 5 });
    await course("publishLessons", {
      lessons: [
        {
          materialId,
          version: 1,
          visibility: { open: true, expectedGeneration: 1 },
        },
      ],
    });
    await operation(
      "courses/club",
      { action: "include", kind: "course", id },
      author,
    );
    const amount=6000;
    const clubOffer = await (
      await operation(
        "commerce/offers",
        {
          title: "Клуб наблюдателей",
          amount,
          parts: [
            { kind: "club", id: clubId, title: "Клуб", days: null, months: 12 },
          ],
        },
        author,
      )
    ).json();
    if(situation==="trial"){
      const {beginTrial}=await import("./trial.mjs");
      return beginTrial({db,login,listen,operation,preparePurchase,author,offer,materialId,standalone,clubOffer:{id:clubOffer.id,amount}});
    }
    const accounts = {};
    for (const role of ["recipient", "buyer", "member"]) {
      const session = await login(role + "@example.test");
      accounts[role] = (
        await (await operation("account", undefined, session)).json()
      ).accountId;
      if (role !== "recipient")
        await preparePurchase(
          session,
          role === "buyer" ? offer.id : clubOffer.id,
        );
    }
    await configureAuthor("revoke", authorEmail);
    await operation("auth/sign-out", {}, author);
    return {
      accounts,
      publicLesson: materialId,
      recipientLesson: standalone.materialId,
      clubOffer: clubOffer.id,
      course: id,
    };
  }
  if (!(await configureAuthor("revoke", authorEmail)))
    throw Error("Preparation role remained active");
  await operation("auth/sign-out", {}, author);
  if (situation === "visit")
    return { start: "/offers/" + offer.id, cookie: "" };
  if (situation !== "learner") throw Error("Unknown scenario preparation");
  const cookie = await login(scenarioEmail);
  await preparePurchase(cookie, offer.id);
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
await migrate(db);
const { apiServer } = await import("../../dist/apps/server/api.js");
process.env.API_URL = await listen(apiServer);
const { webServer } = await import("../../dist/apps/web/web.js");
const origin = await listen(webServer);
const stateFile = join(root, "fixture.json");
const fixture = fresh
  ? await seed()
  : JSON.parse(await readFile(stateFile, "utf8"));
if (situation === "migration") {
  process.env.COMMUNITY_SETTINGS = JSON.stringify({ targets: fixture.targets });
  if (fixture.proof?.cohort && !process.env.SCENARIO_COMMUNITY_PORT) {
    const { cohortBot } = await import("./cohort-bot.mjs");
    await cohortBot(operation, fixture.proof.cohort.expired?.members ?? fixture.proof.cohort.members);
  }
}
if (fresh && situation!=="trial") await writeFile(stateFile, JSON.stringify(fixture), { mode: 0o600 });
if (situation === "profiles") {
  // The host chooses only a role key. Prepared account IDs never come from the browser.
  const { identityConnection } =
    await import("../../dist/apps/server/modules/identity/adapters/database.js");
  const { issueVerifiedSession } =
    await import("../../dist/apps/server/modules/identity/adapters/better-auth.js");
  const cookies = { guest: "" };
  for (const role of ["recipient", "buyer", "member"]) {
    const id = fixture.accounts[role];
    const valid = await db.query(
      'SELECT FROM identity."user" u WHERE id=$1 AND email=$2 AND NOT EXISTS(SELECT FROM identity.author a WHERE a.user_id=u.id)',
      [id, role + "@example.test"],
    );
    if (valid.rowCount !== 1)
      throw Error("Verification profile is no longer prepared");
    const reply = await identityConnection
      .transaction()
      .execute((tx) => issueVerifiedSession(id, tx));
    if (!reply.ok) throw Error("Verification session unavailable");
    cookies[role] = reply.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
  }
  // Updates ship with the image and apply once, transactionally, in the synthetic database only.
  const updates = await Array.fromAsync(
    glob("*/migrations/profile-updates/*.sql", { cwd: "scenario-schema" }),
  );
  await db.query(
    "CREATE TABLE IF NOT EXISTS verification_updates (name text PRIMARY KEY)",
  );
  for (const name of updates.sort()) {
    await db.query("BEGIN");
    if (
      !(
        await db.query("SELECT FROM verification_updates WHERE name=$1", [name])
      ).rowCount
    ) {
      await db.query("SELECT set_config('profile.catalogue',$1,true)", [
        JSON.stringify({ ...fixture, clubTerms }),
      ]);
      await db.query(await readFile(join("scenario-schema", name), "utf8"));
      await db.query("INSERT INTO verification_updates VALUES($1)", [name]);
    }
    await db.query("COMMIT");
  }
  if (
    !(await (await operation("courses/club", undefined, cookies.member)).json())
      .expires
  )
    await preparePurchase(cookies.member, fixture.clubOffer);
  process.send({ origin, cookies, publicLesson: fixture.publicLesson });
  // Renew the internal seven-day sessions on the next visit.
  setTimeout(() => process.exit(0), 6 * 24 * 60 * 60 * 1000).unref();
} else process.send({ origin, ...fixture });
if(situation!=="trial") await db.end();
