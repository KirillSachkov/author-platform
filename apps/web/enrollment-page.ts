import type { z } from "zod";
import type {
  EnrollmentMode,
  EnrollmentView,
  enrollmentSettings,
} from "../../packages/contracts/club-enrollment.js";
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
  const info =
    state.waiting && state.mode !== "open"
      ? "Ты в листе ожидания следующего набора."
      : signup
        ? "Оставь заявку на следующий набор. Запись бесплатна и не даёт доступа к клубу."
        : "";
  const login = guestDestination
    ? `<a class="btn btn-acc" href="/account?returnTo=${encodeURIComponent(guestDestination)}">${signup ? "Войти, чтобы записаться" : "Проверить своё участие"}</a>`
    : "";
  const button =
    state.waiting || signup
      ? `<form data-club-waitlist="${state.waiting ? "leave" : "join"}" data-revision="${state.revision}"><button type="submit" class="btn ${state.waiting ? "sec" : "btn-acc"}">${state.waiting ? "Выйти из листа" : "Записаться в лист ожидания"}</button><p class="ferr" role="status"></p></form>`
      : "";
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
