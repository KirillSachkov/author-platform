import type {
  LibraryOverview,
  LibrarySelection,
} from "../../packages/contracts/club-library.js";
import { escapeHtml as h } from "./html.js";

export const modes: Record<LibrarySelection["mode"], string> = {
  setup: "Поручение для агента",
  explain: "Подсказка об устройстве",
  adapt: "Подсказка по адаптации",
  diagnose: "Подсказка по диагностике",
  update: "Подсказка по обновлению",
};
export function relations(
  bundle: LibraryOverview,
  item: Pick<LibraryOverview, "required" | "optional">,
) {
  const titles = (keys: string[]) =>
    keys
      .map((key) =>
        h(bundle.components.find((c) => c.id === key)?.title ?? key),
      )
      .join(", ");
  return [
    item.required.length ? "Нужны – " + titles(item.required) : "",
    item.optional.length ? "По выбору – " + titles(item.optional) : "",
  ]
    .filter(Boolean)
    .map((line) => `<small>${line}</small>`)
    .join("");
}

export function libraryFailure(status: number) {
  switch (status) {
    case 401:
      return "Войди в кабинет и повтори запрос.";
    case 403:
      return "Доступ закрыт. Проверь членство в клубе и разрешение.";
    case 404:
      return "Запрос не найден в этом аккаунте.";
    case 409:
      return "Состав изменился или запрос уже использован. Выбери комплект заново.";
    case 410:
      return "Срок истёк или запрос отменён. Скопируй новое поручение.";
    case 429:
      return "Слишком много попыток. Начни заново позже.";
    default:
      return "Не удалось проверить запрос. Обнови страницу.";
  }
}
