import type { ServerResponse } from "node:http";
import type { CrmContext } from "../../packages/contracts/crm.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { workHead, workPage, workPolicy } from "./work-shell.js";

const zone = { timeZone: "Europe/Moscow" } as const;
export function adminDate(
  value: string,
  options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" },
) {
  return new Intl.DateTimeFormat("ru", { ...zone, ...options })
    .format(new Date(value))
    .replace(/ г\.| г$/, "")
    .replace(/\.$/, "");
}
export const adminHead = (title: string, aside = "") =>
  `<div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap"><h1 class="h1" style="flex: 1">${h(title)}</h1>${aside}</div>`;
export const adminTitle = (title: string, link = "") =>
  `<div class="sh"><h2 class="h2">${h(title)}</h2>${link}</div>`;
export interface AdminRow {
  icon: string;
  tone?: string;
  title: string;
  sub?: string;
  aside?: string;
  route?: string;
}
// Titles and details arrive escaped, so that a row can hold its own markup.
export function adminRow(row: AdminRow) {
  const tag = row.route ? "a" : "div";
  return `<${tag} class="row"${row.route ? ` href="${h(row.route)}"` : ""}><span class="pl ${row.tone ?? ""}">${workIcon(row.icon, 18)}</span><span class="rt"><span class="rtt">${row.title}</span><span class="rts">${row.sub ?? ""}</span></span>${row.aside ?? ""}</${tag}>`;
}
export const rowLink = (label: string) => `<span class="link">${label}</span>`;
export const emptyRow = (text: string) =>
  `<div class="row"><span class="rts">${h(text)}</span></div>`;

export function adminShell(page: {
  title: string;
  active: string;
  body: string;
  narrow?: boolean;
  scripts?: string[];
  context?: CrmContext;
}) {
  return workPage({
    title: page.title,
    kind: "admin",
    active: page.active,
    body: `<div class="pg adm${page.narrow ? " narrow" : ""}">${page.body}</div>`,
    ...(page.scripts ? { scripts: page.scripts } : {}),
    ...(page.context ? { context: page.context } : {}),
  });
}
// A page without rights shows no menu of the cabinet it belongs to.
export function closedPage(title: string, message: string) {
  return `<!doctype html><html lang="ru" data-scheme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${h(title)} · Кабинет автора</title>${workHead}</head><body class="work"><div class="vp"><main class="view"><div class="pg narrow adm">${adminHead(title)}<div class="card adm-stack"><p class="lead">${h(message)}</p><a class="btn pri auto" href="/account">Личный кабинет</a></div></div></main></div></body></html>`;
}
export function sendAdmin(
  res: ServerResponse,
  status: number,
  html: string,
  preview?: "media",
) {
  res
    .writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        preview === "media" ? workPolicy + "; media-src 'self'" : workPolicy,
    })
    .end(html);
}
export function sendClosed(
  res: ServerResponse,
  status: number,
  forbidden = "Этот раздел доступен автору.",
) {
  const [title, message] =
    status === 401
      ? ["Войди в кабинет", "Войди по почте, чтобы открыть раздел автора."]
      : status === 403
        ? ["Доступ закрыт", forbidden]
        : [
            "Не удалось загрузить страницу",
            "Сервис временно недоступен. Обнови страницу позже.",
          ];
  sendAdmin(res, status, closedPage(title, message));
}
