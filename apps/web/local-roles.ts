import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  localRolePath,
  localRolesEnabled,
  localStateOf,
  type LocalRole,
} from "../../packages/contracts/local-roles.js";

export const localRequest = new AsyncLocalStorage<boolean>();
export function allowLocalRoles(req: IncomingMessage) {
  return (
    localRolesEnabled() &&
    req.headersDistinct.host?.length === 1 &&
    /^(127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(req.headers.host ?? "") &&
    !Object.keys(req.headers).some((key) =>
      /^(forwarded|via|x-real-ip|cf-connecting-ip|x-forwarded-.*)$/.test(key),
    )
  );
}

const labels: Record<LocalRole, [string, string]> = {
  guest: ["Гость", "Не вошёл"],
  new: ["Вошёл по почте", "Ничего не покупал"],
  telegram: ["Вошёл через Telegram", "Ничего не покупал, почты нет"],
  course: ["Купил один курс", "Клуба нет"],
  club: ["Клуб на месяц", "Разовая оплата, Telegram не подключён"],
  renewing: ["Клуб с автопродлением", "Списание через 20 дней"],
  ending: ["Клуб скоро закончится", "Осталось 2 дня, продление отключено"],
  ended: ["Клуб закончился", "Неделю назад"],
  declined: ["Продление не прошло", "Банк отклонил оплату сегодня"],
  buyer: ["Ученик", "Все курсы и клуб навсегда"],
  author: ["Автор", "Откроется админка"],
};
const roles = Object.keys(labels) as LocalRole[];

export function currentRole(
  cabinet: Pick<Cabinet, "author" | "email"> | null,
): LocalRole {
  if (!cabinet) return "guest";
  if (cabinet.author) return "author";
  // Only the way in through Telegram leaves an account without an email.
  if (cabinet.email === null) return "telegram";
  return localStateOf(cabinet.email) ?? "buyer";
}

// The panel stands wherever the page has a free corner, so one page may hold it twice:
// styles show the copy that fits the window. A page without the common shell shows one button.
export function rolePanel(
  current: LocalRole,
  place: "header" | "menu" | "sidebar" | "footer" | "corner" | "alone",
) {
  if (!localRequest.getStore()) return "";
  const choice = (role: LocalRole) =>
    `<button type="button" data-local-role="${role}" aria-pressed="${role === current}">${labels[role][0]}</button>`;
  const main: LocalRole[] =
    place === "alone" ? [] : ["guest", "buyer", "author"];
  const id = "local-states-" + place;
  const more = `<button type="button" class="local-more" popovertarget="${id}" aria-pressed="${!main.includes(current)}">${place === "alone" ? labels[current][0] : "Статус"}</button>`;
  const list = roles
    .map(
      (role) =>
        `<button type="button" data-local-role="${role}" aria-pressed="${role === current}"><b>${labels[role][0]}</b><small>${labels[role][1]}</small></button>`,
    )
    .join("");
  return `<div class="local-roles in-${place}" role="group" aria-label="Роль на локальном стенде" data-role-path="${localRolePath}">${main.map(choice).join("")}${more}<div popover class="local-states" id="${id}"><p>Открыть эту страницу как</p>${list}</div></div><script type="module" src="/local-roles.js"></script>`;
}
