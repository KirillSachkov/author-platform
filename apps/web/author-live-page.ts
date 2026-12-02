import type { LiveItem } from "../../packages/contracts/live.js";
import type { TargetCard } from "../../packages/contracts/club-guides.js";
import {
  authorModes,
  backBar,
  editPage,
  field,
  menu,
  option,
  segment,
  select,
  toggle,
} from "./author-page.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { authorLive } from "./author-routes.js";
import { date } from "./live-page.js";

const part = (at: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("ru", { timeZone: "Europe/Moscow", ...options })
    .format(new Date(at))
    .replace(/\.$/, "");
function fields(e?: LiveItem) {
  // The form always uses Moscow time, including on devices in another timezone.
  const [day = "", time = ""] = e
    ? new Date(Date.parse(e.at) + 3 * 3600000)
        .toISOString()
        .slice(0, 16)
        .split("T")
    : [];
  return {
    title: field(
      "Тема эфира",
      `<input class="inp" required maxlength="200" name="title" value="${h(e?.title ?? "")}">`,
    ),
    when: `<div style="display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px">${field("Дата", `<span class="inp">${workIcon("cal", 18)}<input type="date" required name="day" value="${day}"></span>`)}${field("Время", `<span class="inp"><input type="time" required name="time" value="${time}"><span class="mut">МСК</span></span>`)}</div>`,
    link: field(
      "Где",
      `<span class="inp">${workIcon("tg", 18)}<input required type="url" name="link" maxlength="2048" placeholder="https://" value="${h(e?.link ?? "")}"></span>`,
    ),
  };
}
const options = (targets: TargetCard[], selected: string[] = []) =>
  targets.map((t) => option(t.id, t.title, selected.includes(t.id))).join("");
const reference = (e: LiveItem) =>
  `data-id="${e.id}" data-version="${e.version}"`;
const column = 'style="display: flex; flex-direction: column; gap: 14px"';
const notify = toggle("notify", "Отправить в Telegram", {
  note: "Участникам с включённым уведомлением",
});

function scope(e: LiveItem, targets: TargetCard[]) {
  return e.courseId
    ? (targets.find((t) => t.kind === "course" && t.id === e.courseId)?.title ??
        "Курс")
    : "Клуб";
}
function row(e: LiveItem, targets: TargetCard[]) {
  const route = `${authorLive}/${e.id}`;
  const status = e.materials.length
    ? " · запись"
    : e.announced
      ? " · объявлен"
      : "";
  return `<div class="row"><span class="ldt${e.courseId ? " course" : ""}" aria-hidden="true"><b style="font-size: 20px">${part(e.at, { day: "numeric" })}</b><span class="mono">${part(e.at, { month: "short" }).slice(0, 3)}</span></span><a class="rt" href="${route}"><span class="rtt">${h(e.title)}</span><span class="rts">${h(scope(e, targets))} · ${part(e.at, { hour: "2-digit", minute: "2-digit" })}${status}</span></a><a class="ib" style="width: 32px" href="${route}" aria-label="${h(`Управлять эфиром «${e.title}»`)}">${workIcon("more", 18)}</a></div>`;
}
function recordForm(e: LiveItem, targets: TargetCard[]) {
  const materials = targets.filter((t) => t.kind === "material");
  return `<form class="card rec" style="display: flex; flex-direction: column; gap: 10px; border-color: var(--acc)" data-live="record" ${reference(e)}><div style="display: flex; gap: 12px; align-items: center"><span class="pl ink">${workIcon("video", 18)}</span><a class="rt" href="${authorLive}/${e.id}"><span class="rtt">${h(e.title)} · ${part(e.at, { day: "numeric", month: "long" })}</span></a>${menu("Дополнительные материалы", `<label>Дополнительные материалы<select name="extra" multiple>${options(materials, e.materials.slice(1))}</select></label><a href="/author/materials">Создать материал с видео или файлом</a>`)}</div><label class="drop" style="min-height: 100px">${workIcon("upload", 22)}<select name="recording" required aria-label="Запись">${option("", "Выбери опубликованный материал") + options(materials, e.materials.slice(0, 1))}</select></label><button class="btn pri">Прикрепить запись</button></form>`;
}
function schedule(items: LiveItem[], targets: TargetCard[]) {
  const planned = items.filter((e) => !e.started);
  const past = items.filter((e) => e.started && !e.materials.length);
  const recorded = items.filter((e) => e.materials.length);
  const rows = (list: LiveItem[]) =>
    `<div class="rows">${list.map((e) => row(e, targets)).join("")}</div>`;
  const head = (title: string, first = false) =>
    `<div class="sh"${first ? ' style="margin-top: 0"' : ""}><h2 class="h2">${title}</h2></div>`;
  const created = fields();
  const courses = targets.filter((t) => t.kind === "course");
  const form = `<form class="card" ${column} data-live="schedule"><h2 class="h2">Новый эфир</h2>${created.title}${created.when}<div class="aud">${segment(
    "scope",
    "Для кого",
    [
      ["club", "Клуб"],
      ...(courses.length ? ([["course", "Курс"]] as [string, string][]) : []),
    ],
    "club",
  )}<div class="audc">${select("course", options(courses), 'aria-label="Курс"')}</div></div>${created.link}<button class="btn acc">Запланировать</button></form>`;
  return `<div class="g2" style="margin-top: 4px; align-items: start"><div>${head("Запланированы", true)}${planned.length ? rows(planned) : '<p class="fine">Эфиров пока нет.</p>'}${past.length ? head("Прошли без записи") + past.map((e) => recordForm(e, targets)).join("") : ""}${recorded.length ? head("Записи") + rows(recorded) : ""}</div><div>${form}</div></div>`;
}
function manage(e: LiveItem, targets: TargetCard[], preview: boolean) {
  const ref = reference(e);
  const edited = fields(e);
  const state = e.materials.length
    ? "Запись опубликована"
    : e.started
      ? "Эфир начался"
      : e.announced
        ? "Эфир объявлен"
        : "В расписании";
  const remind =
    !e.started && Date.parse(e.at) > Date.now()
      ? `<form data-live="reminder" ${ref}><input type="hidden" name="enabled" value="${!e.remind}"><button class="btn line" aria-pressed="${e.remind}">${workIcon("bell", 18)}${e.remind ? "Отменить напоминание" : "Напомнить за час"}</button></form>`
      : "";
  const materials = e.materials
    .map(
      (id, i) =>
        `<a class="row" href="/lessons/${id}"><span class="pl${i ? "" : " ink"}">${workIcon(i ? "text" : "video", 18)}</span><span class="rt"><span class="rtt">${i ? "Материал " + i : "Смотреть запись"}</span></span>${workIcon("chev", 18)}</a>`,
    )
    .join("");
  const head = `<div class="card" ${column}><div style="display: flex; gap: 12px; align-items: center"><span class="ldt${e.courseId ? " course" : ""}" aria-hidden="true"><b style="font-size: 20px">${part(e.at, { day: "numeric" })}</b><span class="mono">${part(e.at, { month: "short" }).slice(0, 3)}</span></span><span class="rt"><h1 class="h2">${h(e.title)}</h1><span class="rts">${h(scope(e, targets))} · ${date(e.at)} · ${state}</span></span></div><a class="btn sec" href="${h(e.link)}" rel="noreferrer">${workIcon("ext", 18)}Перейти на встречу</a>${preview ? "" : remind}</div>`;
  const overview = `<div>${head}${materials ? `<div class="sh"><h2 class="h2">Запись и материалы</h2></div><div class="rows">${materials}</div>` : ""}</div>`;
  if (preview) return overview;
  const announce = e.announced
    ? ""
    : `<form class="card" ${column} data-live="announce" ${ref}><h2 class="h2">Объявление</h2>${notify}<button class="btn pri">Объявить эфир</button></form>`;
  const start = `<form class="card" ${column} data-live="start" ${ref}><h2 class="h2">Начало</h2>${notify}<button class="btn pri">Подтвердить начало</button></form>`;
  const actions = e.started
    ? recordForm(e, targets)
    : `<form class="card" ${column} data-live="reschedule" ${ref}><h2 class="h2">Расписание</h2>${edited.title}${edited.when}${edited.link}<button class="btn acc">Сохранить расписание</button></form>${announce}${start}`;
  return `<div class="g2" style="margin-top: 4px; align-items: start">${overview}<div class="stacked">${actions}</div></div>`;
}
export function authorLivePage(
  items: LiveItem[],
  detail: boolean,
  targets: TargetCard[],
  preview: boolean,
) {
  const event = detail ? items[0] : undefined;
  return editPage({
    title: event ? event.title : "Эфиры",
    active: "lives",
    body: `${backBar("Эфиры", detail ? authorLive : "/author", event ? authorModes(`${authorLive}/${event.id}`, preview) : "")}<div class="pg">${event ? "" : '<h1 class="sr">Эфиры</h1>'}${event ? manage(event, targets, preview) : schedule(items, targets)}</div>`,
    scripts: ["/live.js"],
  });
}
