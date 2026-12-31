import type {
  LibraryOverview,
  LibrarySelection,
} from "../../packages/contracts/club-library.js";
import { escapeHtml as h } from "./html.js";

export const modes: Record<LibrarySelection["mode"], string> = {
  explain: "Объяснить устройство",
  setup: "Настроить с нуля",
  adapt: "Адаптировать проект",
  diagnose: "Найти проблему",
  update: "Проверить обновления",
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
