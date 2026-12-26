import type {
  WorkshopView,
  WorkshopItem,
  WorkshopPreferences,
} from "../../packages/contracts/workshop.js";
import { escapeHtml as h } from "./html.js";

const time = (s: string) =>
  new Intl.DateTimeFormat("ru", {
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(s)) + " по местному времени";
const button = (text: string, action: string, primary = false) =>
  `<button class="btn ${primary ? "pri" : "sec"}" type="submit" value="${action}">${text}</button>`;
const form = (e: WorkshopItem, body: string) =>
  `<form class="adm-form" data-slug="${h(e.slug)}" data-version="${e.version}">${body}</form>`;
const field = (label: string, name: string, type = "text", attributes = "") =>
  `<label class="field"><span class="flab">${label}</span><input required class="inp" type="${type}" name="${name}" ${attributes}></label>`;
const dates =
  field("Начало по местному времени", "startsAt", "datetime-local") +
  field("Окончание по местному времени", "endsAt", "datetime-local");
const check = (name: string, text: string, checked = false) =>
  `<label class="adm-check"><input type="checkbox" name="${name}"${checked ? " checked" : ""}>${text}</label>`;
function preferences(view: WorkshopView, p: WorkshopPreferences | null) {
  return (
    check("notices", "Получать уведомления о практикуме", p?.notices ?? true) +
    (view.canEmailBackup
      ? check(
          "emailBackup",
          "Получить письмо на подтверждённую почту, если Telegram недоступен",
          p?.emailBackup,
        )
      : "") +
    check(
      "marketing",
      "Согласен получать рекламные сообщения о клубе",
      p?.marketing,
    )
  );
}
function session(e: WorkshopItem, view: WorkshopView) {
  const r = e.registration;
  const after = e.phase === "offer";
  const links = r
    ? after
      ? (e.recorded
          ? button("Смотреть запись", "replay", true)
          : "<p>Готовим запись.</p>") + button("Предложение клуба", "offer")
      : e.phase === "live"
        ? button("Перейти на эфир", "live", true)
        : ""
    : "";
  const choice = r?.choice ?? (after ? "replay" : "live");
  return `<section class="card adm-stack"><h2 class="h2">${h(e.title)}</h2><p>${time(e.startsAt)}${e.phase === "live" ? " · В эфире" : ""}</p>
 <p class="fine">Запись и предложение клуба доступны после эфира до ${time(e.closesAt)}.</p>
 ${
   view.identity === "guest"
     ? ""
     : form(
         e,
         `${r ? `<strong>Ты записан · ${r.choice === "live" ? "Эфир" : "Запись"}</strong>` : ""}${links}
 ${after ? `<input type="hidden" name="choice" value="${choice}">` : `<fieldset class="adm-set"><legend>Как участвуешь?</legend><label class="adm-check"><input type="radio" name="choice" value="live" ${choice === "live" ? "checked" : ""}>Приду на эфир</label><label class="adm-check"><input type="radio" name="choice" value="replay" ${choice === "replay" ? "checked" : ""}>Посмотрю запись</label></fieldset>`}
 ${preferences(view, r ?? view.waiting)}${button(r ? "Сохранить настройки" : after ? "Записаться на просмотр" : "Записаться", "register", !r)}`,
       )
 }
 </section>`;
}
export function workshopContent(view: WorkshopView) {
  const guest = view.identity === "guest";
  const w = view.waiting;
  const items = view.items.filter((e) => e.phase !== "closed");
  const list = items.length
    ? items.map((e) => session(e, view)).join("")
    : "<p>Следующую дату объявим позже. Оставь заявку в лист ожидания.</p>";
  const wait = guest
    ? '<a class="btn pri" href="/account?returnTo=%2Fworkshop">Войти и записаться</a>'
    : w || !items.length
      ? `<form class="card adm-form"><h2 class="h2">${w ? "Ты в листе ожидания" : "Следующий практикум"}</h2>${preferences(view, w)}${button(w ? "Сохранить настройки" : "Встать в лист ожидания", "wait", true)}${w ? button("Выйти из листа ожидания", "leave") : ""}</form>`
      : "";
  return (
    list +
    wait +
    (view.identity === "telegram"
      ? '<p class="fine">Для резервных писем подтверди почту и привяжи Telegram в <a class="link" href="/account?connect=telegram">кабинете</a>. Затем открой практикум на сайте и включи резервную почту.</p>'
      : "")
  );
}

export function workshopEditor(view: WorkshopView) {
  const items = view.items
    .map((e) => {
      const edit =
        e.phase === "upcoming"
          ? form(e, dates + button("Перенести эфир", "reschedule"))
          : e.phase === "offer"
            ? form(
                e,
                field("Ссылка на запись", "replayUrl", "url") +
                  button(
                    e.recorded ? "Заменить запись" : "Опубликовать запись",
                    "record",
                  ),
              )
            : "";
      return `<section class="card adm-stack"><h2 class="h2">${h(e.title)}</h2><p>${time(e.startsAt)} · Регистраций ${e.registrations}</p><p class="fine">${e.phase === "closed" ? "Набор завершён" : "Набор до " + time(e.closesAt)}</p>${edit}</section>`;
    })
    .join("");
  return `<p>В листе ожидания · ${view.waitlistSize}</p>${items}
 <form class="card adm-form"><h2 class="h2">Новая дата</h2>
 ${field("Код набора", "slug", "text", 'pattern="[a-z0-9_\\-]{1,40}" placeholder="may-2028"')}
 ${field("Тема", "title", "text", 'maxlength="140"')}${dates}
 ${field("Ссылка на эфир", "liveUrl", "url")}${field("Код предложения клуба", "offerId")}
 ${field("Сколько часов после эфира открыта запись и предложение", "windowHours", "number", 'min="1" max="8760" value="72"')}
 ${button("Открыть регистрацию", "schedule", true)}</form>`;
}
