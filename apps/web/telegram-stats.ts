import type { IncomingMessage, ServerResponse } from "node:http";
import type { z } from "zod";
import {
  funnelStatistics,
  funnelPath,
} from "../../packages/contracts/funnels.js";
import {
  adminDate,
  adminHead,
  adminShell,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
import { escapeHtml as h } from "./html.js";

type Report = z.infer<typeof funnelStatistics>;
const date = (at: string) =>
  adminDate(at, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
function metrics(items: Record<string, number | string | undefined>) {
  return Object.entries(items)
    .map(
      ([label, value]) =>
        `<div><dt class="fine">${label}</dt><dd>${value ?? "–"}</dd></div>`,
    )
    .join("");
}
function progress(done: number, total: number) {
  return total
    ? `<progress value="${done}" max="${total}" aria-label="Принято Telegram"></progress><span>${Math.round((done * 100) / total)}%</span>`
    : "";
}
function sourceCard(s: Report["sources"][number]) {
  return `<article class="card adm-record tg-stat" data-kind="source">
<div class="fine">Воронка · ${h(s.source)}</div>
<h2 class="h2">${h(s.title)}</h2>
<p class="fine">${s.lastEntry ? "Последний запуск · " + date(s.lastEntry) : "Запусков пока нет"}</p>
<dl>${metrics({ "Запустили бот": s.starts, "Получили материал": s.received, "Открыто ссылок": s.opened })}</dl>
<div class="tg-rate">${progress(s.received, s.starts)}</div>
<details><summary>Подробнее о воронке</summary>
<dl>${metrics({ "Всего запусков": s.entries, "Новые по этой метке": s.fresh, "Пришли с других меток": s.returning, "Отправлено материалов": s.delivered, Подписались: s.subscriptions, Отписались: s.stops })}</dl>
<p class="fine">Считаем человека один раз на метку, даже если он запускал бот несколько раз. Процент показывает, для какой доли людей Telegram принял хотя бы один материал. Открытия считаются по выданным ссылкам на публикации.</p></details></article>`;
}
function mailingCard(m: Report["broadcasts"][number]) {
  return `<article class="card adm-record tg-stat" data-kind="mail">
<div class="fine">${m.channel ? "Пост в канал" : "Рассылка"} · ${date(m.at)}</div>
<h2 class="h2">${h(m.title)}</h2>
<p class="tg-preview">${h(m.preview)}</p>
<dl>${metrics({ [m.channel ? "Каналы" : "Получили"]: m.delivered + " из " + m.total, "В очереди": m.pending, Отклонено: m.rejected })}</dl>
<div class="tg-rate">${progress(m.delivered, m.total)}</div>
<details><summary>Статус отправки</summary><dl>${metrics({ Пропущено: m.suppressed, "Исход неизвестен": m.unknown })}</dl>
<p class="fine">Указано время начала по плану. ${m.channel ? "Показана отправка в канал. Число зрителей неизвестно." : "В аудитории учтены уникальные адресаты. Статусы отражают попытки отправки."}</p></details></article>`;
}
function page(report: Report) {
  const sources = report.sources;
  const mail = report.broadcasts;
  const titles = new Map(report.publications.map((p) => [p.id, p.title]));
  const count = sources.length + mail.length + report.materials.length;
  const title = "Статистика Telegram";
  return adminShell({
    title,
    active: "settings",
    scripts: ["/telegram-stats.js"],
    body: `
${adminHead(title, '<a class="link" href="/author/funnels">Цепочки и рассылки</a>')}
<p class="fine">За всё время · Москва. Доставка означает, что Telegram принял сообщение. Прочтение не отслеживается.</p>
<div class="tg-tools"><input type="search" class="inp" aria-label="Поиск по названию, метке или тексту" placeholder="Название, метка или текст" id="tg-search">
<select class="inp" id="tg-kind" aria-label="Тип отправки"><option value="">Все (${count})</option><option value="source">Воронки (${sources.length})</option><option value="mail">Рассылки и посты (${mail.length})</option><option value="material">Материалы (${report.materials.length})</option></select></div>
<p role="status" id="tg-empty" ${count ? "hidden" : ""}>${count ? "Ничего не найдено. Измени запрос или фильтр." : "Здесь появятся воронки со ссылками и подтверждённые рассылки."}</p>
<section class="tg-stats">${[
      ...sources.map((s) => ({ at: s.lastEntry ?? "", html: sourceCard(s) })),
      ...report.materials.map((m) => ({
        at: "",
        html: `<article class="card adm-record tg-stat" data-kind="material">
<div class="fine">Материал · Все метки</div>
<h2 class="h2">${h(titles.get(m.id) ?? "Снятая публикация · " + m.id.slice(0, 8))}</h2>
<dl>${metrics({ "Получатели с открытием": m.engaged + " из " + m.people, "Выдано ссылок": m.links, "Открыто ссылок": m.opened })}</dl>
<p class="fine">Считаем получателя один раз по всем меткам, если открыли хотя бы одну из его ссылок. Ссылку могли переслать.</p></article>`,
      })),
      ...mail.map((m) => ({ at: m.at, html: mailingCard(m) })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .map((row) => row.html)
      .join("")}</section>`,
  });
}
export async function serveTelegramStats(
  req: IncomingMessage,
  res: ServerResponse,
) {
  try {
    const reply = await fetch(new URL(funnelPath, process.env.API_URL), {
      method: "POST",
      headers: {
        Cookie: req.headers.cookie ?? "",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action: "list", statistics: true }),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!reply.ok) return sendClosed(res, reply.status);
    const report = funnelStatistics.parse(await reply.json());

    sendAdmin(res, 200, page(report));
  } catch {
    sendClosed(res, 503);
  }
}
