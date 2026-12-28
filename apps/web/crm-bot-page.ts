import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { noSource, type CrmView } from "../../packages/contracts/crm.js";
import {
  funnelPath,
  funnelStatistics,
  sourceTag,
} from "../../packages/contracts/funnels.js";
import { adminShell, closedPage, sendAdmin } from "./admin-shell.js";
import { readCrm, refuse } from "./crm-api.js";
import {
  appsNote,
  crmCard,
  crmHead,
  crmRoutes,
  emptyCard,
  facts,
  funnelKind,
  fullNote,
  funnelTable,
  growthChart,
  more,
  number,
  palette,
  personLink,
  share,
  stepOf,
  stepsChart,
  stepSwitch,
  table,
  tiles,
  when,
} from "./crm-parts.js";
import {
  openPerson,
  peopleCommand,
  peopleTable,
  peopleTools,
} from "./crm-people.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export function botTiles(bot: CrmView<"bot">["bot"]) {
  return tiles([
    {
      label: "Всего людей",
      value: number(bot.people),
      note: `+${number(bot.today)} сегодня, +${number(bot.yesterday)} вчера`,
      route: crmRoutes.subscribers,
    },
    {
      label: "Можно писать",
      value: number(bot.reachable),
      note: bot.people ? share(bot.reachable, bot.people) + " от всех" : "",
      route: crmRoutes.subscribers + "?filter=reachable",
    },
    {
      label: "Отписались",
      value: number(bot.left),
      note: bot.left ? share(bot.left, bot.people) + " от всех" : "никто",
      route: crmRoutes.subscribers + "?filter=left",
    },
    {
      label: "Заблокировали",
      value: number(bot.blocked),
      note: bot.blocked ? share(bot.blocked, bot.people) + " от всех" : "никто",
      route: crmRoutes.subscribers + "?filter=blocked",
    },
  ]);
}
export async function serveBot(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const view = await readCrm(req.headers.cookie, { action: "bot" });
  if (typeof view === "number") return refuse(res, view);
  const step = stepOf(url.searchParams);
  const colour = palette(view.funnels);
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Telegram-бот",
      active: "bot",
      context: view,
      body: `${crmHead("Telegram-бот")}${botTiles(view.bot)}
${crmCard("Новые люди", growthChart(view.growth, step, colour, view), stepSwitch(url, step))}
${crmCard("Воронки", funnelTable(view.funnels, colour) + fullNote(view.bot.full) + appsNote(view.funnels, view.appsSince), more(crmRoutes.funnels, "Все воронки"))}`,
    }),
  );
}

/** The mailings and the materials the bot has sent. Only the funnels keep these numbers. */
async function statistics(cookie: string | undefined) {
  const reply = await fetch(new URL(funnelPath, process.env.API_URL), {
    method: "POST",
    headers: { cookie: cookie ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({ action: "list", statistics: true }),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!reply.ok) throw new Error("Funnel statistics unavailable");
  return funnelStatistics.parse(await reply.json());
}
function materials(report: z.infer<typeof funnelStatistics> | null) {
  if (!report) return `<p class="lead">Не удалось загрузить материалы.</p>`;
  if (!report.materials.length)
    return `<p class="lead">Бот ещё не выдавал материалы с сайта.</p>`;
  const titles = new Map(report.publications.map((p) => [p.id, p.title]));
  return table(
    "Материалы из бота",
    [
      { title: "Материал" },
      { title: "Получили", right: true },
      { title: "Открыли", right: true },
    ],
    report.materials.map((m) => [
      `<b>${h(titles.get(m.id) ?? "Снятая публикация · " + m.id.slice(0, 8))}</b>`,
      number(m.people),
      `${number(m.engaged)} <span class="mut">${share(m.engaged, m.people)}</span>`,
    ]),
  );
}
async function serveFunnel(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  source: string,
) {
  const cookie = req.headers.cookie;
  const [view, people, drawer] = await Promise.all([
    readCrm(cookie, { action: "source", source }),
    readCrm(cookie, peopleCommand(url, "bot", source)),
    openPerson(cookie, url),
  ]);
  if (view === 404)
    return sendAdmin(
      res,
      404,
      closedPage("Воронка не найдена", "Проверь метку в адресе."),
    );
  if (typeof view === "number") return refuse(res, view);
  if (typeof people === "number") return refuse(res, people);
  const { funnel, message } = view;
  const step = stepOf(url.searchParams);
  const plain = funnel.source === noSource;
  const visitors = funnel.steps.started + funnel.full;
  const state = plain
    ? ""
    : funnel.stopped
      ? '<span class="badge">Остановлена</span>'
      : '<span class="badge ok">Работает</span>';
  const views = `<form id="manual-views" class="cr-views" method="post"><input type="hidden" name="source" value="${h(funnel.source)}"><label class="field"><span class="flab">Просмотры ролика</span><input class="inp" type="number" min="0" name="views" value="${funnel.views ?? ""}" required></label><button class="btn sm sec" type="submit">Сохранить</button><output class="fine" role="status"></output></form>`;
  sendAdmin(
    res,
    200,
    adminShell({
      title: funnel.title,
      active: "funnels",
      context: view,
      scripts: ["/crm.js", ...(plain ? [] : ["/views.js"])],
      body: `<a class="link adm-back" href="${crmRoutes.funnels}">${workIcon("back", 18)}Воронки</a>${crmHead(funnel.title, state)}
<div class="cr-split"><div>${crmCard("Где останавливаются", stepsChart(funnel.steps) + fullNote(funnel.full) + appsNote([funnel], view.appsSince))}
${crmCard(
  "Новые в этой воронке",
  growthChart(view.growth, step, () => "cr-c1", view),
  stepSwitch(url, step),
)}</div>
<div>${crmCard(
        "Факты",
        facts([
          ["Метка", plain ? "–" : `<code>${h(funnel.source)}</code>`],
          ["Что выдаёт", funnelKind(funnel)],
          [
            "Просмотры ролика",
            funnel.views === null ? "не внесены" : number(funnel.views),
          ],
          [
            "Из просмотра в бот",
            funnel.views ? share(visitors, funnel.views) : "–",
          ],
          ["Впервые в боте", `${number(funnel.first)} из ${number(visitors)}`],
          ["Всего запусков", number(funnel.entries)],
          ["Можно писать", number(funnel.reachable)],
          ["Отписались", number(funnel.left)],
          ["Последний вход", when(funnel.lastEntry)],
        ]) + (plain ? "" : views),
      )}${message ? crmCard("Что получает человек", `<div class="cr-bubble"><p>${h(message.text)}</p>${message.button ? `<span>${h(message.button)}</span>` : ""}</div>`) : ""}</div></div>
<h2 class="h2 cr-gap">Люди</h2>${peopleTools(url, people, "bot")}${peopleTable(url, people, "bot")}${drawer}`,
    }),
  );
}
export async function serveFunnelList(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const asked = url.searchParams.get("source");
  const source =
    asked === noSource ? noSource : sourceTag.safeParse(asked).data;
  if (source) return serveFunnel(req, res, url, source);
  const [view, report] = await Promise.all([
    readCrm(req.headers.cookie, { action: "bot" }),
    statistics(req.headers.cookie).catch(() => null),
  ]);
  if (typeof view === "number") return refuse(res, view);
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Воронки",
      active: "funnels",
      context: view,
      body: `${crmHead("Воронки")}${crmCard(
        "Все воронки",
        funnelTable(view.funnels, palette(view.funnels)) +
          `<p class="fine">Человек считается один раз в каждой воронке, куда заходил, поэтому сумма может быть больше ${number(view.bot.people)}.</p>` +
          appsNote(view.funnels, view.appsSince),
      )}${crmCard("Материалы из бота", materials(report))}`,
    }),
  );
}
const messageKinds: Record<string, string> = {
  material: "Материал воронки",
  step: "Следующее сообщение воронки",
  broadcast: "Рассылка",
  service: "Служебное",
};
function undelivered(url: URL, view: CrmView<"bot">) {
  if (!view.undelivered.length) return "";
  return `<div id="undelivered">${crmCard(
    "Не дошли за неделю",
    table(
      "Не дошли за неделю",
      [
        { title: "Человек" },
        { title: "Сообщение" },
        { title: "Что случилось" },
        { title: "Когда" },
      ],
      view.undelivered.map((d) => [
        d.person ? personLink(url, d.person) : "–",
        h(messageKinds[d.kind] ?? d.kind),
        d.state === "rejected"
          ? "Telegram отклонил: бот заблокирован или аккаунт удалён"
          : "Telegram не ответил, дошло ли",
        `<span class="cr-nw">${when(d.at)}</span>`,
      ]),
    ),
  )}</div>`;
}
export async function serveMail(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const [view, report, drawer] = await Promise.all([
    readCrm(req.headers.cookie, { action: "bot" }),
    statistics(req.headers.cookie).catch(() => null),
    openPerson(req.headers.cookie, url),
  ]);
  if (typeof view === "number") return refuse(res, view);
  const mail = report?.broadcasts;
  const body = !mail
    ? emptyCard("Не удалось загрузить рассылки", "Обнови страницу позже.")
    : mail.length
      ? crmCard(
          "Отправленные и запланированные",
          table(
            "Рассылки",
            [
              { title: "Рассылка" },
              { title: "Когда" },
              { title: "Кому", right: true },
              { title: "Доставлено", right: true },
              { title: "В очереди", right: true },
              { title: "Не дошло", right: true },
            ],
            mail.map((m) => [
              `<b>${h(m.title)}</b><span class="rts cr-clip">${h(m.preview)}</span>`,
              `<span class="cr-nw">${when(m.at)}</span>`,
              m.channel ? "Канал" : number(m.total),
              `${number(m.delivered)} <span class="mut">${share(m.delivered, m.total)}</span>`,
              number(m.pending),
              number(m.rejected) +
                (m.unknown
                  ? `<span class="rts cr-nw">ещё ${number(m.unknown)} без ответа</span>`
                  : "") +
                (m.suppressed
                  ? `<span class="rts cr-nw">${number(m.suppressed)} не отправляли</span>`
                  : ""),
            ]),
          ) +
            '<p class="fine">Доставлено – Telegram принял сообщение. Прочитал ли его человек, Telegram не сообщает. Переходы по кнопкам рассылки бот пока не записывает. «Не отправляли» – человек отписался или заблокировал бот до отправки.</p>',
        )
      : emptyCard(
          "Рассылок ещё не было",
          `Написать сейчас можно ${number(view.bot.reachable)} из ${number(view.bot.people)} человек. После первой отправки здесь появится доставка.`,
        );
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Рассылки",
      active: "mail",
      context: view,
      body: crmHead("Рассылки") + body + undelivered(url, view) + drawer,
      scripts: ["/crm.js"],
    }),
  );
}
