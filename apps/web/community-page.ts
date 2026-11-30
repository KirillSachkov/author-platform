import { onboarding } from "./onboarding.js";
import { cabinetHead, cabinetNavigation } from "./cabinet-shell.js";
import { editorPage, publishedGuides } from "./club-guides-page.js";
import { buyerSupportLink } from "./buyer-support.js";
import { clubContent } from "./club-page.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { communityView } from "../../packages/contracts/community.js";
import { readPostBody } from "./auth-proxy.js";
import { escapeHtml as h } from "./html.js";
export function renderSteps(raw: unknown) {
  const { linked, rows, introduction } = communityView.parse(raw);
  if (!introduction && !rows.length) return "";
  const welcome = introduction
    ? `<section aria-label="Приветствие автора">${introduction.text ? `<p>${h(introduction.text)}</p>` : ""}${introduction.video ? `<a href="${h(introduction.video)}">Посмотреть приветствие автора</a>` : ""}</section>`
    : "";
  const steps = rows
    .map((row) => {
      const channel = row.kind === "channel";
      const label = {
        preparing: "Готовим доступ",
        outside: channel ? "Вступить в канал" : "Вступить в группу",
        member: channel ? "Вы в канале" : "Вы в группе",
        requested: "Заявка отправлена",
        restricted: "Вступление ограничено. Обратись в поддержку.",
        unavailable: "Пока не удалось проверить",
      }[row.state];
      return `<article><h3>${h(row.title)}</h3>${row.state === "outside" ? `<button data-invite="${row.id}">${label}</button>` : `<p>${label}</p>`}${row.state === "restricted" ? buyerSupportLink() : ""}${row.state === "member" ? (row.url ? `<a href="${h(row.url)}">Открыть</a>` : `<button data-invite="${row.id}">Открыть</button>`) : ""}</article>`;
    })
    .join("");
  return `<h2>С чего начать</h2>${welcome}${rows.length ? `<section aria-label="Подключение сообществ">${linked ? "<p>Telegram подключён</p>" : '<a href="/account#connect-telegram" target="_blank" rel="noopener">Подключить Telegram</a>'}${steps}<button data-check>Проверить ещё раз</button></section>` : ""}`;
}
export async function serveCommunity(
  req: IncomingMessage,
  res: ServerResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const target = /^\/communities\/([a-f0-9-]{36})$/.exec(req.url ?? "")?.[1];
  const url = new URL(req.url ?? "/", "http://localhost");
  if ((target || url.pathname === "/club") && req.method === "GET") {
    const title = target ? "Сообщество" : "Клуб";
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    const cookie = req.headers.cookie ?? "";
    const edit = url.searchParams.get("edit");
    const result =
      !target && edit
        ? await editorPage(cookie, edit === "1" ? null : edit)
        : {
            status: 200,
            content: `<h1>${title}</h1>${target ? "" : await clubContent(cookie)}${onboarding(target ? "target-" + target : "club")}${target ? "" : await publishedGuides(cookie)}`,
          };
    res
      .writeHead(result.status)
      .end(
        `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>${cabinetHead}<body class="cabinet-home">${cabinetNavigation("Главная")}<main class="club-space">${result.content}</main></body></html>`,
      );
    return;
  }
  const path = req.url ?? "";
  const fragment = path.endsWith("/steps");
  if (
    !/^\/api\/v1\/community\/(?:club|(?:target-)?[a-f0-9-]{36})(?:\/(?:steps|[a-f0-9-]{36}))?$/.test(
      path,
    )
  ) {
    res.writeHead(404).end();
    return;
  }
  let body;
  if (req.method === "POST" && !fragment) {
    body = await readPostBody(req, res);
    if (body === undefined) return;
  } else if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  const response = await fetch(
    new URL(fragment ? path.slice(0, -6) : path, process.env.API_URL),
    {
      headers: {
        Cookie: req.headers.cookie ?? "",
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { method: "POST", body }),
      redirect: "error",
    },
  );
  res.setHeader(
    "Content-Type",
    fragment ? "text/html; charset=utf-8" : "application/json",
  );
  if (fragment && response.ok) {
    res.end(renderSteps(await response.json()));
    return;
  }
  res.writeHead(response.status).end(await response.text());
}
