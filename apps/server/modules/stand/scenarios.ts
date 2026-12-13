import { fork, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { readdir, readFile, rm } from "node:fs/promises";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import { requireAuthor } from "../identity/index.js";
import {
  isSituation,
  lifetimeReport,
  migrationReason,
  ownerHost,
  runHost,
  scenarioControl,
  scenarioMenu,
  situations,
} from "../../../../packages/contracts/scenarios.js";
import {
  currentRun,
  databaseName,
  databasePassword,
  releaseRun,
  reserveRun,
  resetDatabase,
  setPhase,
  type Run,
} from "./adapters/runs.js";

const root = "/var/lib/scenarios";
const ready = z.object({
  origin: z.url().regex(/^http:\/\/127\.0\.0\.1:\d+$/),
  start: z.string().regex(/^\/(?!\/)/),
  cookie: z.string(),
  caption: z.string().optional(),
  aliases: z
    .record(
      z.string().regex(/^\/materials\/[a-z0-9-]+$/),
      z.string().regex(/^\/lessons\/[a-f0-9-]{36}$/),
    )
    .optional(),
});
const lifetimeReady = ready.extend({ proof: lifetimeReport });
type Runtime = z.infer<typeof ready> & {
  child: ChildProcess;
  id: string;
  proof?: z.infer<typeof lifetimeReport>;
};
let live: Runtime | undefined;
let grant:
  | {
      id: string;
      ownerCookie: string;
      ownerOrigin: string;
      tickets: Map<string, number>;
      browser: string;
    }
  | undefined;
let pending = Promise.resolve();
function exclusive<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}
function escape(value: string) {
  return value.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
}
function page(res: ServerResponse, body: string) {
  res
    .writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; form-action 'self'; frame-ancestors 'none'",
    })
    .end(
      '<!doctype html><html lang="ru" data-scheme="light"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Проверка платформы</title><link rel="stylesheet" href="/author.css"><script src="/cabinet-theme.js"></script><body class="work"><div class="vp"><main class="view"><div class="pg narrow adm adm-scenario">' +
        body +
        "</div></main></div></body></html>",
    );
}
function navigate(res: ServerResponse, location: string, label: string) {
  const href = escape(location);
  page(
    res,
    `<meta http-equiv="refresh" content="0;url=${href}"><a href="${href}">${label}</a>`,
  );
}
function redirect(res: ServerResponse, location: string) {
  res.writeHead(303, { location }).end();
}
function token() {
  return randomBytes(32).toString("hex");
}
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGKILL");
  await exited;
}
async function runtime(run: Run) {
  if (live?.id === run.id) return live;
  const fresh = run.phase === "creating";
  const directory = join(root, run.id);
  if (fresh) {
    await resetDatabase(run.id, true);
    await rm(directory, { recursive: true, force: true });
  }
  const key = createHmac("sha256", process.env.BETTER_AUTH_SECRET!)
    .update(run.id)
    .digest("hex");
  const env = {
    PGHOST: process.env.PGHOST,
    PGUSER: databaseName(run.id),
    PGPASSWORD: databasePassword(run.id),
    PGDATABASE: databaseName(run.id),
    REVISION: process.env.REVISION,
    SCENARIO_CHILD: "1",
    SCENARIO_CUTOVER: run.cutover ?? undefined,
    SCENARIO_ROOT: directory,
    SCENARIO_SITUATION: run.situation.startsWith("migration-")
      ? "migration"
      : run.situation,
    SCENARIO_INBOX: join(directory, "mail"),
    MATERIAL_OBJECT_ROOT: join(directory, "objects"),
    BETTER_AUTH_SECRET: key,
    TELEGRAM_INTERNAL_SECRET: token(),
    TELEGRAM_ACCOUNT_URL: "/account",
    STAND_PROJECT: "scenario-" + run.id,
  };
  const child = fork(
    "tools/scenarios/runtime.mjs",
    [fresh ? "create" : "resume", run.situation],
    { env, stdio: ["ignore", "ignore", "inherit", "ipc"] },
  );
  child.once("exit", () => {
    if (live?.child === child) live = undefined;
  });
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    run.situation.startsWith("migration-") ? 90000 : 30000,
  );
  try {
    const options = { signal: controller.signal };
    const messages: unknown[] = await Promise.race([
      once(child, "message", options),
      once(child, "exit", options).then(() => {
        throw Error("Scenario runtime exited");
      }),
    ]);
    const result = (
      run.situation === "migration-lifetime" ? lifetimeReady : ready
    ).parse(messages[0]);
    if (fresh) await setPhase(run.id, "active");
    live = { ...result, child, id: run.id };
    return live;
  } catch (error) {
    await stop(child);
    throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
async function clean(run: Run) {
  await setPhase(run.id, "cleaning");
  grant = undefined;
  if (live) await stop(live.child);
  await resetDatabase(run.id, false);
  await rm(join(root, run.id), { recursive: true, force: true });
  await releaseRun(run.id);
}
function transferReport(proof: NonNullable<Runtime["proof"]>) {
  const { cohort } = proof;
  const reasons: Record<z.infer<typeof migrationReason>, string> = {
    account: "Кабинет не сопоставлен",
    participant: "Нет действующего права на курс",
    renewal: "Обнаружено платное продление",
    prepayment: "Не подтверждена разовая предоплата",
    missing: "Ученик пропущен в списке",
    publication: "Проверь публикацию",
    link: "Проверь прежнюю ссылку",
    programme: "Проверь состав курса",
    grant: "Проверь основание доступа",
    scope: "Проверь объём доступа",
    community: "Проверь доступ к сообществу",
    reading: "Проверь отметку о прочтении",
  };
  const details =
    cohort.phase === "scheduled"
      ? "Дата перехода ещё не наступила."
      : `Проверено на ${escape(cohort.observedAt)}. Бессрочных членств – ${cohort.lifetimeCount}. Новых платежей – ${cohort.paymentDelta}.`;
  function section(title: string, items: string[]) {
    const list = items
      .map((item) => {
        const reason = migrationReason.parse(item.split(":")[0]);
        return `<li>${escape(reasons[reason])} (${escape(item)})</li>`;
      })
      .join("");
    return `<section><h2>${title}</h2>${list ? "<ul>" + list + "</ul>" : "<p>Расхождений нет.</p>"}</section>`;
  }
  const report =
    cohort.phase === "lifetime"
      ? section("На сверку по итогам проверки", cohort.review) +
        section("На момент второй партии", cohort.second.review)
      : "";
  return `<p>${details}</p>${report}<a href="${scenarioControl}/report">Отчёт JSON</a>`;
}
function finishForm(action: string) {
  return `<form method="post" action="${action}"><button>Завершить и очистить</button></form>`;
}
async function manage(req: IncomingMessage, res: ServerResponse, path: string) {
  const host = req.headers.host ?? "";
  if (!ownerHost.test(host) || runHost.test(host)) {
    res.writeHead(403).end();
    return;
  }
  const origin = "http://" + host;
  if (req.method !== "GET" && req.headers.origin !== origin) {
    res.writeHead(403).end();
    return;
  }
  const ownerCookie = req.headers.cookie ?? "";
  const auth = await requireAuthor(new Headers({ cookie: ownerCookie }));
  if (!auth.ok) {
    res.writeHead(auth.status).end();
    return;
  }
  await exclusive(async () => {
    let run = await currentRun();
    const key = path.match(/^\/start\/([a-z-]+)$/)?.[1];
    if (!run && req.method === "POST" && key && isSituation(key)) {
      let cutover: string | null = null;
      if (key.startsWith("migration")) {
        let form = "";
        for await (const chunk of req as AsyncIterable<Buffer>) {
          if (form.length + chunk.length > 128) {
            res.writeHead(413).end();
            return;
          }
          form += chunk.toString();
        }
        cutover = new URLSearchParams(form).get("cutover");
        if (
          !cutover ||
          !z.iso.date().safeParse(cutover).success ||
          cutover < "2020-01-01"
        ) {
          res
            .writeHead(400)
            .end(
              "Для синтетического курса укажи дату перехода с 2020-01-01 в формате ГГГГ-ММ-ДД.",
            );
          return;
        }
      }
      run = await reserveRun(auth.account.accountId, key, cutover);
    }
    if (run && run.owner_id !== auth.account.accountId) {
      res.writeHead(403).end();
      return;
    }
    if (
      req.method === "GET" &&
      path === "/report" &&
      run?.phase === "active" &&
      run.situation === "migration-lifetime"
    ) {
      const proof = lifetimeReport.parse((await runtime(run)).proof);
      res
        .writeHead(200, {
          "content-type": "application/json",
          "cache-control": "no-store",
        })
        .end(JSON.stringify(proof));
      return;
    }
    if (req.method === "GET" && path === "") {
      let report = "";
      if (run?.situation === "migration-lifetime" && run.phase === "active") {
        const proof = lifetimeReport.parse((await runtime(run)).proof);
        report = transferReport(proof);
      }
      const link = '<a href="' + scenarioMenu + '">К выбору ситуаций</a>';
      page(
        res,
        run
          ? `<h1>${situations[run.situation].title}</h1><p>${situations[run.situation].steps}</p>${report}<form method="post" action="${scenarioControl}/resume/${run.id}"><button>Продолжить прогон</button></form>${finishForm(scenarioControl + "/finish/" + run.id)}${link}`
          : "<h1>Активного прогона нет</h1>" + link,
      );
      return;
    }
    if (!run || req.method !== "POST") {
      res.writeHead(404).end();
      return;
    }
    if (path === "/finish/" + run.id) {
      await clean(run);
      redirect(res, scenarioMenu);
      return;
    }
    if (!(key && isSituation(key)) && path !== "/resume/" + run.id) {
      res.writeHead(404).end();
      return;
    }
    if (run.phase === "cleaning" || (key && key !== run.situation)) {
      redirect(res, scenarioControl);
      return;
    }
    await runtime(run);
    const short = run.id.replaceAll("-", "");
    const previous = grant?.id === run.id ? grant : undefined;
    const ticket = token();
    const tickets = new Map(
      [...(previous?.tickets ?? [])]
        .filter(([, until]) => until > Date.now())
        .slice(-7),
    );
    tickets.set(ticket, Date.now() + 60000);
    grant = {
      id: run.id,
      ownerCookie,
      ownerOrigin: origin,
      tickets,
      browser: previous?.browser ?? token(),
    };
    const port = new URL(origin).hostname.endsWith(".localhost")
      ? (await readFile("/tmp/scenario-web-port", "utf8")).trim()
      : new URL(origin).port || "80";
    if (!/^\d{1,5}$/.test(port) || +port > 65535 || +port < 1) {
      res.writeHead(400).end();
      return;
    }
    navigate(
      res,
      `http://run-${short}.localhost${port ? ":" + port : ""}/__scenario/enter/${ticket}`,
      "Открыть сценарий",
    );
  });
}
function toolbar(run: Run) {
  const situation = situations[run.situation];
  return `<aside aria-label="Проверка платформы" style="background:#e6f0e7;color:#172d21;padding:12px;font:16px/1.45 system-ui"><strong>${situation.title} · ${situation.role}</strong><p>${situation.steps}</p><a href="/__scenario/mail" target="_blank" rel="noopener">Тестовая почта</a> ${run.situation === "telegram" ? '<a href="/__scenario/message">Сообщение Telegram</a>' : ""} ${finishForm("/__scenario/finish")}</aside>`;
}
async function view(
  req: IncomingMessage,
  res: ServerResponse,
  short: string,
  path: string,
) {
  const access = grant;
  const target = live;
  const run = await currentRun();
  if (
    !run ||
    !access ||
    run.phase !== "active" ||
    run.id.replaceAll("-", "") !== short ||
    access.id !== run.id ||
    target?.id !== run.id ||
    !new RegExp("^run-" + short + "\\.localhost(?::\\d+)?$").test(
      req.headers.host ?? "",
    )
  ) {
    res.writeHead(410).end("Прогон завершён. Вернись в меню проверки.");
    return;
  }
  const auth = await requireAuthor(new Headers({ cookie: access.ownerCookie }));
  if (!auth.ok || auth.account.accountId !== run.owner_id) {
    res.writeHead(403).end();
    return;
  }
  if (target !== live || grant?.browser !== access.browser) {
    res.writeHead(410).end();
    return;
  }
  const ticket = path.match(/^\/__scenario\/enter\/([a-f0-9]{64})$/)?.[1];
  const cookies = (req.headers.cookie ?? "").split(/;\s*/);
  if (
    req.method === "GET" &&
    ticket &&
    Date.now() < (grant.tickets.get(ticket) ?? 0)
  ) {
    grant.tickets.delete(ticket);
    const set = [
      "scenario_access=" +
        access.browser +
        "; HttpOnly; SameSite=Strict; Path=/",
    ];
    if (!cookies.some((c) => c.startsWith("scenario_seen="))) {
      for (const c of target.cookie.split("; ").filter(Boolean))
        set.push(c + "; HttpOnly; SameSite=Lax; Path=/");
      set.push("scenario_seen=1; HttpOnly; SameSite=Lax; Path=/");
    }
    res.setHeader("set-cookie", set);
    // A document at this origin establishes the Strict cookie after a cross-site navigation.
    navigate(res, target.start, "Открыть сценарий");
    return;
  }
  if (!cookies.includes("scenario_access=" + access.browser)) {
    res.writeHead(403).end();
    return;
  }
  if (
    req.method !== "GET" &&
    req.headers.origin !== "http://" + req.headers.host
  ) {
    res.writeHead(403).end();
    return;
  }
  if (req.method === "POST" && path === "/__scenario/finish") {
    await exclusive(async () => {
      if ((await currentRun())?.id === run.id) await clean(run);
    });
    navigate(
      res,
      access.ownerOrigin + scenarioMenu,
      "Вернуться к выбору ситуаций",
    );
    return;
  }
  if (
    run.situation.startsWith("migration") &&
    req.method === "GET" &&
    path.startsWith("/materials/")
  ) {
    const destination = target.aliases?.[path.split("?")[0]!];
    if (destination)
      res
        .writeHead(302, { location: destination, "cache-control": "no-store" })
        .end();
    else res.writeHead(404).end();
    return;
  }
  if (req.method === "GET" && path === "/__scenario/mail") {
    const dir = join(root, run.id, "mail");
    const messages = await Promise.all(
      (await readdir(dir))
        .filter((f) => f.endsWith(".json"))
        .map(async (f) =>
          z
            .object({
              email: z.string(),
              subject: z.string(),
              text: z.string(),
            })
            .parse(JSON.parse(await readFile(join(dir, f), "utf8"))),
        ),
    );
    page(
      res,
      toolbar(run) +
        '<h1>Тестовая почта</h1><p><a href="/__scenario/mail">Обновить</a></p>' +
        messages
          .map(
            (m) =>
              `<article><h2>${escape(m.subject)}</h2><p>${escape(m.email)}</p><p>${escape(m.text)}</p></article>`,
          )
          .join(""),
    );
    return;
  }
  if (
    req.method === "GET" &&
    path === "/__scenario/message" &&
    target.caption
  ) {
    page(
      res,
      toolbar(run) +
        "<h1>Локальная имитация Telegram</h1><p>Входящее сообщение: /start</p><p>" +
        escape(target.caption) +
        '</p><a href="/account">Перейти в кабинет</a>',
    );
    return;
  }
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.startsWith("/__scenario/")
  ) {
    res.writeHead(404).end();
    return;
  }
  const inner = new URL(target.origin);
  const upstream = request(
    inner,
    {
      path,
      method: req.method,
      headers: {
        host: inner.host,
        origin: inner.origin,
        cookie: cookies.filter((c) => !c.startsWith("scenario_")).join("; "),
        "content-type": req.headers["content-type"] ?? "",
      },
    },
    (reply) => {
      const htmlPage = reply.headers["content-type"]?.startsWith("text/html");
      if (htmlPage) delete reply.headers["content-length"];
      res.writeHead(reply.statusCode ?? 503, {
        ...reply.headers,
        "cache-control": "no-store",
        "referrer-policy": "same-origin",
      });
      if (!htmlPage) {
        reply.pipe(res);
        return;
      }
      let html = "";
      reply.setEncoding("utf8");
      reply.on("data", (chunk: string) => {
        html += chunk;
      });
      reply.on("end", () =>
        res.end(
          html.replace(/<main\b[^>]*>/i, (match) => match + toolbar(run)),
        ),
      );
    },
  );
  upstream.on("error", () =>
    res.headersSent ? res.destroy() : res.writeHead(503).end(),
  );
  req.pipe(upstream);
}
export async function serveScenario(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("cache-control", "no-store");
  res.setHeader("referrer-policy", "same-origin");
  const path = (req.url ?? "").slice("/internal/scenarios/".length);
  if (path === "manage" || path.startsWith("manage/")) {
    await manage(req, res, path.slice(6));
    return;
  }
  const match = /^view\/([a-f0-9]{32})(\/.*)$/.exec(path);
  if (match?.[1] && match[2]) {
    await view(req, res, match[1], match[2]);
    return;
  }
  res.writeHead(404).end();
}
