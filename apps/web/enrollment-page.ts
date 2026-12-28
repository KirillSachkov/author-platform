import type { z } from "zod";
import type {
  EnrollmentMode,
  EnrollmentView,
  enrollmentSettings,
} from "../../packages/contracts/club-enrollment.js";
import { waitlistNotice } from "../../packages/contracts/club-windows.js";
import type { ClubWindowsState } from "../../packages/contracts/club-windows.js";
import { escapeHtml as h } from "./html.js";

export const enrollmentLabels: Record<EnrollmentMode, string> = {
  closed: "Набор закрыт",
  waitlist: "Лист ожидания",
  open: "Набор открыт",
};

export function enrollmentNotice(
  state: EnrollmentView,
  guestDestination?: string,
) {
  const signup = state.mode === "waitlist" && !state.waiting;
  const title =
    state.waiting && state.mode === "open"
      ? "Ты в листе ожидания"
      : enrollmentLabels[state.mode];
  // Without a consent a place in the list stays silent until the person asks for messages.
  const ask = state.waiting && state.notices === false && state.mode !== "open";
  const info =
    state.waiting && state.mode !== "open"
      ? "Ты в листе ожидания следующего набора." +
        (state.notices
          ? " Об открытии продаж бот напишет в Telegram, привязанный к кабинету."
          : "")
      : signup
        ? "Оставь заявку на следующий набор. Запись бесплатна и не даёт доступа к клубу."
        : "";
  const login = guestDestination
    ? `<a class="btn btn-acc" href="/account?returnTo=${encodeURIComponent(guestDestination)}">${signup ? "Войти, чтобы записаться" : "Проверить своё участие"}</a>`
    : "";
  const form = (action: "join" | "leave", label: string) =>
    `<form data-club-waitlist="${action}" data-revision="${state.revision}" data-notices="${waitlistNotice.edition}"><button type="submit" class="btn ${action === "leave" ? "sec" : "btn-acc"}">${label}</button><p class="ferr" role="status"></p></form>`;
  const terms = `<p class="fine">${h(waitlistNotice.site)}</p>`;
  const button =
    (signup ? terms + form("join", "Записаться в лист ожидания") : "") +
    (ask ? terms + form("join", "Получать сообщения") : "") +
    (state.waiting ? form("leave", "Выйти из листа") : "");
  return `<section class="card enrollment-card"><h2 class="h2">${title}</h2>${info ? `<p class="lead">${info}</p>` : ""}${login || button}</section>`;
}

function modes(selected: EnrollmentMode) {
  return Object.entries(enrollmentLabels)
    .map(
      ([key, title]) =>
        `<option value="${key}"${selected === key ? " selected" : ""}>${title}</option>`,
    )
    .join("");
}

const utc = (value?: string) =>
  value ? h(new Date(value).toISOString().slice(0, -1)) : "";

/** Several windows do not fit into the form of one schedule. */
export function plannedWindows(state: ClubWindowsState) {
  if (
    !state.windows.some(
      ({ status }) =>
        status === "planned" || status === "early" || status === "open",
    )
  )
    return null;
  return `<section class="card adm-after" id="enrollment"><h2 class="h2">Набор в клуб</h2><p class="lead">${enrollmentLabels[state.effective]} · Заявок – ${state.list.waiting}</p><p class="fine">Наборы идут по окнам продаж. Их меняет агент автора.</p><a class="btn sec" href="/author/waitlist">Окна и лист ожидания</a></section>`;
}

export function enrollmentForm(settings: z.infer<typeof enrollmentSettings>) {
  const { revision, mode, window, effective, authorized, waiting } = settings;
  return `<form class="card adm-form adm-after" id="enrollment" data-enrollment="${revision}">
  <h2 class="h2">Набор в клуб</h2>
  <p class="lead">${enrollmentLabels[effective]} · Заявок – ${waiting}</p>
  ${authorized ? "" : '<p class="fine">Оплата клуба отключена до разрешения запуска. Расписание не включает приём платежей.</p>'}
  <label class="field"><span class="flab">Основной режим</span><select class="inp" name="mode">${modes(mode)}</select></label>
  <label><input type="checkbox" name="schedule"${window ? " checked" : ""}> Сменить режим на время</label>
  <div class="adm-stack" data-window${window ? "" : " hidden"}>
    <label class="field"><span class="flab">Режим на этот период</span><select class="inp" name="scheduledMode">${modes(window?.mode ?? "open")}</select></label>
    <label class="field"><span class="flab">Начало по UTC</span><input class="inp" type="datetime-local" name="startsAt" step="any" value="${utc(window?.startsAt)}"></label>
    <label class="field"><span class="flab">Конец по UTC</span><input class="inp" type="datetime-local" name="endsAt" step="any" value="${utc(window?.endsAt)}"></label>
    <p class="fine">В момент окончания вернётся основной режим. Чтобы отменить расписание, сними флажок и сохрани изменения.</p>
  </div>
  <button class="btn pri" type="submit">Сохранить набор</button>
  <p class="ferr" data-club-status role="status"></p></form>`;
}
