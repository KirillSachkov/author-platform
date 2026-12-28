import type { IncomingMessage, ServerResponse } from "node:http";
import { adminDate, adminShell, sendAdmin } from "./admin-shell.js";
import { readCrm, refuse } from "./crm-api.js";
import {
  crmCard,
  crmHead,
  crmRoutes,
  meters,
  more,
  number,
  personLink,
  plainChart,
  share,
  table,
  tiles,
} from "./crm-parts.js";
import { price } from "./orders.js";
import {
  openPerson,
  peopleCommand,
  peopleTable,
  peopleTools,
} from "./crm-people.js";
import { plural } from "./cabinet-shell.js";
import type { CrmView } from "../../packages/contracts/crm.js";

export async function serveLearning(req: IncomingMessage, res: ServerResponse) {
  const view = await readCrm(req.headers.cookie, { action: "learning" });
  if (typeof view === "number") return refuse(res, view);
  const list = (rows: { title: string; people: number }[], empty: string) =>
    rows.length
      ? meters(rows.map(({ title, people }) => ({ title, value: people })))
      : `<p class="lead">${empty}</p>`;
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Обучение",
      active: "learning",
      context: view,
      body: `${crmHead("Обучение")}${tiles([
        {
          label: "Заходили за неделю",
          value: number(view.week),
          note: view.week
            ? share(view.week, view.menu.accounts) + " аккаунтов"
            : "",
        },
        { label: "Заходили за 30 дней", value: number(view.month) },
        { label: "Аккаунтов на сайте", value: number(view.menu.accounts) },
      ])}<div class="cr-split"><div>${crmCard(
        "Заходили на сайт по дням",
        plainChart(
          "Заходили на сайт по дням",
          view.days.map(({ day, people }) => {
            const at = day + "T12:00:00Z";
            return {
              label: adminDate(at, { day: "numeric" }),
              title: `${adminDate(at, { day: "numeric", month: "short" })} – ${people}`,
              value: people,
            };
          }),
        ),
      )}${crmCard("Что читают", list(view.lessons, "Уроки ещё никто не открывал."))}</div><div>${crmCard("Курсы", list(view.courses, "Курсы ещё никто не открывал."))}</div></div>
<p class="fine cr-after">Заходил – открыл курс, урок или страницу покупки. В списках каждый человек считается один раз за всё время. Твои открытия не учтены.</p>`,
    }),
  );
}

function retention(cohorts: CrmView<"club">["cohorts"]) {
  if (!cohorts.length)
    return `<p class="lead">Удержание появится после первых оплат клуба.</p>`;
  const width = Math.min(Math.max(...cohorts.map((c) => c.kept.length)), 7);
  const month = (name: string) =>
    adminDate(name + "-15T12:00:00Z", { month: "long", year: "numeric" });
  return table(
    "Удержание по месяцу вступления",
    [
      { title: "Вступили" },
      { title: "Человек", right: true },
      ...Array.from({ length: width }, (_, i) => ({
        title: i ? `+${i} мес.` : "Конец месяца",
        right: true,
      })),
    ],
    cohorts.map((c) => [
      `<b>${month(c.month)}</b>`,
      number(c.buyers),
      ...Array.from({ length: width }, (_, i) => {
        const kept = c.kept[i];
        return kept === undefined
          ? ""
          : `<span title="${kept} из ${c.buyers}">${share(kept, c.buyers) || "0%"}</span>`;
      }),
    ]),
  );
}
const modes = {
  closed: "Набор закрыт",
  waitlist: "Открыт лист ожидания",
  open: "Набор открыт",
};
export async function serveMembers(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const cookie = req.headers.cookie;
  const [view, people, drawer] = await Promise.all([
    readCrm(cookie, { action: "club" }),
    readCrm(cookie, peopleCommand(url, "club")),
    openPerson(cookie, url),
  ]);
  if (typeof view === "number") return refuse(res, view);
  if (typeof people === "number") return refuse(res, people);
  const { subscriptions: s } = view;
  const mode = `<span class="badge${view.enrollment === "open" ? " ok" : ""}">${modes[view.enrollment]}</span><a class="link" href="${crmRoutes.waitlist}">Окна и лист ожидания</a>`;
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Участники клуба",
      active: "members",
      context: view,
      scripts: ["/crm.js"],
      body: `${crmHead("Участники клуба", mode)}${tiles([
        {
          label: "Платят за клуб",
          value: number(view.members),
          note: `+${number(view.joined)} и −${number(view.gone)} за месяц`,
          route: crmRoutes.members + "?filter=subscriber",
        },
        {
          label: "Полный доступ",
          value: number(view.full),
          note: "без подписки, в продажах не учтены",
          route: crmRoutes.members + "?filter=full",
        },
        {
          label: `Удержали за ${adminDate(view.retained.month + "-15T12:00:00Z", { month: "long" })}`,
          value: view.retained.before
            ? share(view.retained.kept, view.retained.before) || "0%"
            : "–",
          note: view.retained.before
            ? `${number(view.retained.kept)} из ${number(view.retained.before)}`
            : "к началу месяца никто не платил",
        },
        {
          label: "В чатах клуба",
          value: number(view.chats),
          note: `ещё ${number(view.members + view.full - view.chats)} не вошли`,
        },
        {
          label: "Подписка продлевается",
          value: number(s.active),
          note: `отменили ${number(s.cancelled)}`,
        },
        {
          label: "Закончится за неделю",
          value: number(view.ending),
          note: "без автопродления",
          route: crmRoutes.members + "?filter=ending",
        },
        ...(view.waiting
          ? [
              {
                label: "В листе ожидания",
                value: number(view.waiting),
                route: crmRoutes.waitlist,
              },
            ]
          : []),
      ])}
${
  view.declined.length
    ? crmCard(
        `Списания не прошли · ${price(view.declined.reduce((n, d) => n + d.amount, 0))}`,
        table(
          "Списания не прошли",
          [{ title: "Человек" }, { title: "Сумма", right: true }],
          view.declined.map((d) => [
            personLink(url, d.person),
            price(d.amount),
          ]),
        ),
      )
    : ""
}
${crmCard("Сколько остаются", retention(view.cohorts) + (view.cohorts.length ? '<p class="fine">Возврат считается уходом. Перерыв между двумя оплатами не виден: человек считается участником всё время.</p>' : ""), more(crmRoutes.sales, "Продажи"))}
<h2 class="h2 cr-gap">${plural(people.total, ["человек", "человека", "человек"])} с доступом в клуб</h2>${peopleTools(url, people, "club")}${peopleTable(url, people, "club")}${drawer}`,
    }),
  );
}
