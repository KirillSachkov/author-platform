import { liveFeed, type LiveItem } from "../../packages/contracts/live.js";
import type { TargetCard } from "../../packages/contracts/club-guides.js";
import { escapeHtml as h } from "./html.js";
export const liveRoute = "/courses/live";
const format = (at: string) =>
  new Intl.DateTimeFormat("ru", {
    timeZone: "Europe/Moscow",
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(at)) + " МСК";
function date(at: string) {
  return `<time datetime="${h(at)}">${h(format(at))}</time>`;
}

export function nearestSession(
  items: LiveItem[],
  now = Date.now(),
  course?: string,
) {
  const next = items.find(
    (e) =>
      !e.started &&
      Date.parse(e.at) >= now &&
      (!course || e.courseId === course),
  );
  if (!next)
    return items.length && !course
      ? `<p><a href="${liveRoute}">Все эфиры и записи</a></p>`
      : "";
  return `<section class="panel live-card"><h2>Ближайший эфир</h2><h3><a href="${liveRoute}/${next.id}">${h(next.title)}</a></h3>${date(next.at)}<p><a href="${liveRoute}/${next.id}">${next.remind ? "Напоминание включено" : "Открыть эфир"}</a> · <a href="${liveRoute}">Все эфиры</a></p></section>`;
}
export async function homeLive(cookie: string, course?: string) {
  const r = await fetch(new URL("/api/v1" + liveRoute, process.env.API_URL), {
    headers: { cookie },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error("Schedule unavailable");
  return nearestSession(
    liveFeed.parse(await r.json()).items,
    Date.now(),
    course,
  );
}

function fields(e?: LiveItem) {
  // The form always uses Moscow time, including on devices in another timezone.
  const value = e
    ? new Date(Date.parse(e.at) + 3 * 3600000).toISOString().slice(0, 16)
    : "";
  return `<label>Тема эфира <input required maxlength="200" name="title" value="${h(e?.title ?? "")}"></label><label>Дата и время (МСК) <input required type="datetime-local" name="at" value="${value}"></label><label>Ссылка на встречу <input required type="url" name="link" maxlength="2048" placeholder="https://" value="${h(e?.link ?? "")}"></label>`;
}
function options(targets: TargetCard[], selected: string[] = []) {
  return targets
    .map(
      (t) =>
        `<option value="${t.id}" ${selected.includes(t.id) ? "selected" : ""}>${h(t.title)}</option>`,
    )
    .join("");
}

export function livePage(
  items: LiveItem[],
  detail: boolean,
  targets?: TargetCard[],
) {
  const create =
    targets && !detail
      ? `<section class="panel"><h2>Новый эфир</h2><form data-live="schedule"><label>Аудитория <select name="scope"><option value="club">Клуб</option>${options(targets.filter((t) => t.kind === "course"))}</select></label>${fields()}<button class="primary">Запланировать</button></form></section>`
      : "";
  if (!detail) {
    const groups = [
      { title: "Запланированы", matches: (event: LiveItem) => !event.started },
      {
        title: "Начались · без записи",
        matches: (event: LiveItem) => event.started && !event.materials.length,
      },
      {
        title: "Записи",
        matches: (event: LiveItem) => event.materials.length > 0,
      },
    ];
    const schedule = groups
      .map(({ title, matches }) => {
        const events = items.filter(matches);
        if (!events.length) return "";
        const rows = events
          .map((event) => {
            const day = new Date(event.at);
            const scope =
              targets?.find(
                (t) => t.kind === "course" && t.id === event.courseId,
              )?.title ?? (event.courseId ? "Курс" : "Клуб");
            return `<a class="live-row" href="${liveRoute}/${event.id}"><span class="live-date" aria-hidden="true"><b>${day.toLocaleDateString("ru", { timeZone: "Europe/Moscow", day: "numeric" })}</b>${day.toLocaleDateString("ru", { timeZone: "Europe/Moscow", month: "short" })}</span><span><strong>${h(event.title)}</strong><small>${h(scope)} · ${h(format(event.at))}</small></span></a>`;
          })
          .join("");
        return `<section class="live-group"><h2>${title}</h2><div class="panel">${rows}</div></section>`;
      })
      .join("");
    return `<div class="live-layout live-schedule"><div>${schedule || "<p>Доступных эфиров пока нет.</p>"}</div>${create}</div><script type="module" src="/live.js"></script>`;
  }
  const cards = items
    .map((e) => {
      const ref = `data-id="${e.id}" data-version="${e.version}"`;
      const notify =
        '<label><input type="checkbox" name="notify"> Отправить через Telegram участникам с включённым уведомлением</label>';
      const controls =
        targets && detail
          ? `<section class="panel live-manage"><h2>Действия автора</h2>${
              !e.started
                ? `<form data-live="reschedule" ${ref}>${fields(e)}<button>Сохранить расписание</button></form>${e.announced ? "" : `<form data-live="announce" ${ref}>${notify}<button>Объявить эфир</button></form>`}<form data-live="start" ${ref}>${notify}<button>Подтвердить начало</button></form>`
                : `<form data-live="record" ${ref}><label>Запись <select required name="recording"><option value="">Выбери опубликованный материал</option>${options(
                    targets.filter((t) => t.kind === "material"),
                    e.materials.slice(0, 1),
                  )}</select></label><label>Дополнительные материалы <select name="extra" multiple>${options(
                    targets.filter((t) => t.kind === "material"),
                    e.materials.slice(1),
                  )}</select></label><button>Прикрепить запись с материалами</button></form><a href="/author/materials">Создать материал с видео или файлом</a>`
            }</section>`
          : "";
      const remind =
        !e.started && Date.parse(e.at) > Date.now()
          ? `<form data-live="reminder" ${ref}><input type="hidden" name="enabled" value="${!e.remind}"><button aria-pressed="${e.remind}">${e.remind ? "Отменить напоминание" : "Напомнить за час"}</button></form>`
          : "";
      const status = e.materials.length
        ? "Запись опубликована"
        : e.started
          ? "Эфир начался"
          : e.announced
            ? "Эфир объявлен"
            : "В расписании";
      return `<article class="panel live-card"><small>${e.courseId ? "Эфир курса" : "Эфир клуба"} · ${status}</small><h2><a href="${liveRoute}/${e.id}">${h(e.title)}</a></h2>${date(e.at)}${detail ? `<p><a href="${h(e.link)}" rel="noreferrer">Перейти на встречу</a></p>${remind}${e.materials.map((id, i) => `<p><a href="/lessons/${id}">${i ? "Материал " + i : "Смотреть запись"}</a></p>`).join("")}` : ""}</article>${controls}`;
    })
    .join("");
  return `<div class="live-layout">${detail ? `<a href="${liveRoute}">Все эфиры</a>` : ""}${create}${cards || "<p>Доступных эфиров пока нет.</p>"}</div><script type="module" src="/live.js"></script>`;
}
