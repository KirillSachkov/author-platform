import type { IncomingMessage, ServerResponse } from "node:http";
import {
  waitlistFilter,
  peoplePage,
  type CrmView,
} from "../../packages/contracts/crm.js";
import {
  clubWindowsPath,
  clubWindowsState,
  windowStatistics,
  type ClubWindow,
  type Clock,
} from "../../packages/contracts/club-windows.js";
import { z } from "zod";
import { adminShell, sendAdmin } from "./admin-shell.js";
import { readCrm, refuse } from "./crm-api.js";
import {
  crmCard,
  crmHead,
  facts,
  number,
  personLink,
  sourceTitle,
  table,
  tiles,
  when,
} from "./crm-parts.js";
import { openPerson, pageSteps } from "./crm-people.js";
import { enrollmentLabels } from "./enrollment-page.js";
import { escapeHtml as h } from "./html.js";

const statistics = z.strictObject({ windows: z.array(windowStatistics) });
type Statistics = z.infer<typeof windowStatistics>;
async function readWindows<T>(
  cookie: string | undefined,
  action: "state" | "statistics",
  shape: z.ZodType<T>,
): Promise<T | number> {
  try {
    const reply = await fetch(new URL(clubWindowsPath, process.env.API_URL), {
      method: "POST",
      headers: { cookie: cookie ?? "", "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    return reply.ok ? shape.parse(await reply.json()) : reply.status;
  } catch {
    return 503;
  }
}
export const readWindowsState = (cookie: string | undefined) =>
  readWindows(cookie, "state", clubWindowsState);

const statuses: Record<ClubWindow["status"], string> = {
  planned: "Запланировано",
  early: "Ранний доступ",
  open: "Идёт",
  ended: "Завершено",
  cancelled: "Отменено",
};
/** The clock of the author, already in their time zone. */
const spoken = ({ local }: Clock) =>
  new Date(local.replace(" ", "T") + "Z").toLocaleString("ru-RU", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const time = (at: Clock) =>
  `<time datetime="${h(at.utc)}">${h(spoken(at))}</time>`;
const outcomes = [
  ["delivered", "получили"],
  ["waiting", "ждут"],
  ["rejected", "не доставлено"],
  ["unknown", "ответ не получен"],
  ["suppressed", "снято"],
] as const;

function messages({ messages: plan }: ClubWindow) {
  if (!plan?.items.length) return '<p class="lead">Сообщений нет.</p>';
  return `<p class="fine">${plan.state === "approved" ? "Отправка подтверждена." : "Черновик. Без подтверждения автора ничего не уйдёт."}</p>${table(
    "Сообщения окна",
    [{ title: "Когда" }, { title: "Текст" }, { title: "Итог" }],
    plan.items.map((m) => [
      m.enabled
        ? m.at
          ? time(m.at)
          : "Не уйдёт: нет такого момента"
        : "Выключено",
      `<span style="overflow-wrap:anywhere">${h(m.text)}</span>${m.button ? `<span class="rts">Кнопка: ${h(m.button.label)}</span>` : ""}`,
      outcomes
        .flatMap(([key, label]) =>
          m.outcomes[key] ? [`${label} ${number(m.outcomes[key])}`] : [],
        )
        .join(", ") || "–",
    ]),
  )}`;
}

function windowCard(w: ClubWindow, result: Statistics | undefined) {
  const started = w.status !== "planned" && w.status !== "cancelled";
  return crmCard(
    w.title,
    facts([
      ["Начало", time(w.startsAt)],
      ["Конец", time(w.endsAt)],
      ...(w.earlyAt
        ? [["Ранний доступ для листа", time(w.earlyAt)] as const]
        : []),
      ...(w.mode === "open"
        ? []
        : [["Режим в окне", enrollmentLabels[w.mode]] as const]),
      ["После окна", enrollmentLabels[w.after]],
      ...(result && started
        ? [
            [
              "Итог",
              `ждали ${number(result.waited)}, получили сообщение ${number(result.received)}, открыли предложение ${number(result.opened)}, купили ${number(result.bought)}, всего покупателей ${number(result.boughtAll)}`,
            ] as const,
          ]
        : []),
    ]) + (w.mode === "open" ? messages(w) : ""),
    `<span class="badge${w.status === "open" || w.status === "early" ? " ok" : ""}">${statuses[w.status]}</span>`,
  );
}

const filters: Record<(typeof waitlistFilter.options)[number], string> = {
  waiting: "Ждут",
  reachable: "Можно писать",
  unreachable: "Нельзя писать",
  received: "Получили сообщение",
  unreceived: "Не получили",
  bought: "Купили",
  left: "Вышли",
};
type Row = CrmView<"waitlist">["rows"][number];
const reach: Record<NonNullable<Row["reach"]>, string> = {
  yes: '<span class="badge ok">Можно писать</span>',
  left: '<span class="badge err">Отписка</span>',
  blocked: '<span class="badge err">Блокировка</span>',
  no_telegram: '<span class="badge">Нет Telegram</span>',
};
function lastMessage({ messages: all }: Row) {
  const last = all.findLast((m) => m.state === "delivered") ?? all.at(-1);
  if (!last) return "–";
  const label = outcomes.find(([key]) => key === last.state)![1];
  return `${h(last.window)}<span class="rts">${last.state === "delivered" ? "получено" + (last.opened ? ", открыто" : "") : label}</span>`;
}
function people(url: URL, view: CrmView<"waitlist">, filter: string) {
  const chips = waitlistFilter.options
    .map((key) => {
      const target = new URL(url);
      target.search = key === "waiting" ? "" : "?filter=" + key;
      const on = key === filter;
      return `<a class="chip${on ? " on" : ""}" href="${h(target.pathname + target.search)}"${on ? ' aria-current="true"' : ""}>${filters[key]} <span class="cr-count">${number(view.counts[key])}</span></a>`;
    })
    .join("");
  const list = view.rows.length
    ? `<section class="card cr-card cr-people">${table(
        "Лист ожидания",
        [
          { title: "Человек" },
          { title: "Откуда" },
          { title: "Вступил" },
          { title: "Сообщения" },
          { title: "Последнее окно" },
          { title: "Клуб" },
        ],
        view.rows.map((row) => [
          row.person ? personLink(url, row.person) : "Автор",
          `${h(row.source ? sourceTitle(view, row.source) : row.via === "bot" ? "Бот" : "Сайт")}`,
          `<span class="cr-nw">${when(row.joinedAt)}</span>`,
          row.reach ? reach[row.reach] : "–",
          lastMessage(row),
          row.bought
            ? '<span class="badge gold">Купил</span>'
            : row.leftAt
              ? "Вышел из листа"
              : "–",
        ]),
      )}${pageSteps(url, view)}</section>`
    : '<div class="card cr-empty"><h2 class="h2">Здесь пока никого нет</h2><p class="lead">Люди записываются в боте командой /waitlist, по ссылке с меткой или на странице клуба.</p></div>';
  return `<h2 class="h2 cr-gap">Люди</h2><nav class="chips cr-chips adm-after" aria-label="Кого показать">${chips}</nav>${list}`;
}

/** Shows what the agent of the author has set. Every change is a command of that agent. */
export async function serveWaitlist(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const cookie = req.headers.cookie;
  const filter =
    waitlistFilter.safeParse(url.searchParams.get("filter")).data ?? "waiting";
  const page = Number(url.searchParams.get("page") ?? "1");
  const [state, results, view, drawer] = await Promise.all([
    readWindowsState(cookie),
    readWindows(cookie, "statistics", statistics),
    readCrm(cookie, {
      action: "waitlist",
      filter,
      offset:
        Number.isInteger(page) && page > 0 && page < 10_000
          ? (page - 1) * peoplePage
          : 0,
    }),
    openPerson(cookie, url),
  ]);
  if (typeof state === "number") return refuse(res, state);
  if (typeof view === "number") return refuse(res, view);
  const byWindow = new Map(
    typeof results === "number"
      ? []
      : results.windows.map((r) => [r.window, r]),
  );
  const live = state.windows.filter(
    (w) => w.status !== "ended" && w.status !== "cancelled",
  );
  const past = state.windows
    .filter((w) => !live.includes(w))
    .reverse()
    .slice(0, 10);
  const cards = (items: ClubWindow[]) =>
    items.map((w) => windowCard(w, byWindow.get(w.id))).join("");
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Набор и лист ожидания",
      active: "waitlist",
      context: view,
      scripts: ["/crm.js"],
      body: `${crmHead("Набор и лист ожидания", `<span class="badge${state.effective === "open" ? " ok" : ""}">${enrollmentLabels[state.effective]}</span>`)}${tiles(
        [
          {
            label: "Ждут в листе",
            value: number(state.list.waiting),
            note: state.list.stopped
              ? `отписались ${number(state.list.stopped)}`
              : "",
          },
          {
            label: "Следующая перемена",
            value: state.next ? enrollmentLabels[state.next.mode] : "–",
            note: state.next ? spoken(state.next.at) : "не запланирована",
          },
          {
            label: "Оплата",
            value: state.payment.open ? "Открыта" : "Закрыта",
            note: state.payment.authorized ? "" : "запрещена на сервере",
          },
          {
            label: "Вне окон",
            value: enrollmentLabels[state.mode],
            note: state.timeZone,
          },
        ],
      )}${crmCard("Сейчас", `<p class="lead">${h(state.payment.explanation)}</p><p class="fine">Время – ${h(state.timeZone)}. Окна, лист и сообщения меняет агент по твоему поручению.</p>`)}${cards(live) || crmCard("Окна", '<p class="lead">Окон впереди нет. Действует режим вне окон.</p>')}${past.length ? `<h2 class="h2 cr-gap">Прошедшие окна</h2>${cards(past)}` : ""}${people(url, view, filter)}${drawer}`,
    }),
  );
}
