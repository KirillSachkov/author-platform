import { moduleScript } from "./assets.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  workshopPath,
  workshopCommand,
  workshopView,
} from "../../packages/contracts/workshop.js";
import { readAuthorAccess, readPostBody } from "./auth-proxy.js";
import { adminHead, adminShell, sendAdmin, sendClosed } from "./admin-shell.js";
import { workHead } from "./work-shell.js";

export function isWorkshop(path: string | undefined) {
  return (
    path === "/workshop" || path === "/author/workshop" || path === workshopPath
  );
}
export async function serveWorkshop(req: IncomingMessage, res: ServerResponse) {
  if (req.method === "POST" && req.url === workshopPath) {
    const body = await readPostBody(req, res);
    if (body === undefined) {
      req.resume();
      return;
    }
    const reply = await fetch(new URL(workshopPath, process.env.API_URL), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: req.headers.cookie ?? "",
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
    let result = Buffer.from(await reply.arrayBuffer());
    if (reply.ok && workshopCommand.parse(JSON.parse(body)).action === "list") {
      const list = workshopView.safeParse(JSON.parse(result.toString("utf8")));
      if (!list.success) {
        res
          .writeHead(502, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          })
          .end(JSON.stringify({ error: "unavailable" }));
        return;
      }
      result = Buffer.from(JSON.stringify(list.data));
    }
    res
      .writeHead(reply.status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      })
      .end(result);
    return;
  }
  if (req.method !== "GET" || req.url === workshopPath) {
    res.writeHead(404).end();
    return;
  }
  const owner = req.url === "/author/workshop";
  if (owner) {
    const access = await readAuthorAccess(req.headers.cookie);
    if (access !== 200) {
      sendClosed(res, access);
      return;
    }
  }
  const title = "Открытый практикум";
  const body = `${adminHead(title)}${owner ? '<a class="link" href="/workshop">Страница регистрации</a>' : '<p class="lead">Каждый месяц · Бесплатно · Без ограничения мест</p>'}
 <p class="fine" id="workshop-status" tabindex="-1" role="status"></p><div id="workshop" class="adm-stack">Загружаем расписание…</div>
 <button class="btn sec" id="refresh" type="button">Обновить расписание</button>`;
  res.setHeader("Referrer-Policy", "no-referrer");
  sendAdmin(
    res,
    200,
    owner
      ? adminShell({
          title,
          body,
          narrow: true,
          active: "settings",
          scripts: ["/workshop.js"],
        })
      : `<!doctype html><html lang="ru" data-scheme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>${workHead}</head><body class="work"><div class="vp"><main class="view"><div class="pg narrow adm">${body}</div></main></div>${moduleScript("/workshop.js")}</body></html>`,
  );
}
