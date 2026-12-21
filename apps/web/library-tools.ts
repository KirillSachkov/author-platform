import { hasRecordingLink, recordingFor } from "./linked-recording.js";
import { readerPreview } from "./reader-preview.js";
import type { PublicationFact } from "../../packages/contracts/learning.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
export const materialTypes: [string, string][] = [
  ["", "Все"],
  ["video", "Видео"],
  ["text", "Тексты"],
  ["file", "Шаблоны и файлы"],
];
type Pair = [string, string];
export const stateOptions: Pair[] = [
  ["", "Все"],
  ["new", "Новые"],
  ["started", "Начатые видео"],
];
export const durationOptions: Pair[] = [
  ["", "Любое"],
  ["short", "До 5 минут"],
  ["long", "Больше 5 минут"],
];
export function matchesMaterialType(
  id: string,
  fact: PublicationFact | undefined,
  type: string | null,
) {
  return (
    !type ||
    !materialTypes.some(([key]) => key === type) ||
    (fact?.kind ?? "text") === type ||
    (readerPreview &&
      type === "video" &&
      hasRecordingLink(id, fact?.publishedAt))
  );
}
export function matchesDuration(
  id: string,
  fact: PublicationFact | undefined,
  duration: string | null,
) {
  if (duration !== "short" && duration !== "long") return true;
  const seconds =
    recordingFor(id, fact?.publishedAt)?.seconds ??
    (fact?.kind === "video" ? fact.seconds : (fact?.minutes ?? 0) * 60);
  return !!seconds && (duration === "short" ? seconds <= 300 : seconds > 300);
}
export function libraryTools(
  params: URLSearchParams,
  topics: string[],
  courses: Pair[] | null,
  types: Pair[] = materialTypes,
) {
  const value = (key: string) => params.get(key) ?? "";
  const field = (key: string, opts: Pair[]) =>
    `<input type="hidden" name="${key}" value="${h(opts.find(([id]) => id === value(key))?.[0] ?? "")}">`;
  const select = (key: string, label: string, opts: Pair[]) => {
    const id = "kf-" + key;
    const selected = opts.find(([id]) => id === value(key)) ?? opts[0]!;
    return `<div class="kf-picker">${field(key, opts)}
 <button type="button" class="kf-trigger" popovertarget="${id}" aria-haspopup="menu" aria-controls="${id}" aria-expanded="false"><span class="visually-hidden">${label} </span><span data-caption>${h(selected[1])}</span>${icon("down", 15)}</button>
 <div popover="auto" class="kf-menu" role="menu" aria-label="${label}" id="${id}">${opts.map(([id, text]) => `<button type="button" role="menuitemradio" tabindex="-1" aria-checked="${selected[0] === id}" value="${h(id)}">${key === "type" ? icon(({ video: "play", text: "doc", file: "clip" } as Record<string, string>)[id] ?? "grid", 17) : ""}<span>${h(text)}</span>${icon("check", 16)}</button>`).join("")}</div></div>`;
  };
  const group = (key: string, label: string, opts: Pair[]) =>
    `<div class="kf-group" role="group" aria-label="${label}">${opts.map(([id, text]) => `<button type="button" data-key="${key}" value="${h(id)}" aria-pressed="${value(key) === id}">${h(text)}</button>`).join("")}</div>`;
  const themes: Pair[] = [["", "Все темы"], ...topics.map((t): Pair => [t, t])];
  const formats: Pair[] = types.map(([k, t]) => [
    k,
    !k ? "Все форматы" : k === "file" ? "Файлы" : t,
  ]);
  const scope = value("filter");
  const row = (key: string, label: string, opts: Pair[]) =>
    `<div class="kf-row">${field(key, opts)}<span>${label}</span>${group(key, label, opts)}</div>`;
  const extra =
    courses === null
      ? row("state", "Просмотр", [
          ["", "Все"],
          ["pending", "Не изученные"],
          ["done", "Изученные"],
        ]) +
        row("duration", "Время", durationOptions) +
        row("attachment", "Вложения", [
          ["", "Все"],
          ["yes", "С файлами"],
        ])
      : row("state", "Просмотр", stateOptions) +
        row("duration", "Время", durationOptions) +
        row("course", "Курс", [["", "Все курсы"], ...courses]) +
        row("access", "Доступ", [
          ["", "Любой"],
          ["mine", "Доступные мне"],
          ["open", "Бесплатные"],
        ]) +
        (scope === "saved"
          ? ""
          : row("filter", "Источник", [
              ["", "Все"],
              ["received", "Полученные"],
              ["mine", "Мои материалы"],
              ["live", "Записи эфиров"],
            ]));
  return `<form class="kf" role="search"><div class="kf-line"><label class="kf-search">${icon("search", 19)}<input name="q" type="search" aria-label="Поиск материалов" placeholder="Поиск" value="${h(value("q"))}"></label>
 <div class="kf-compact">${select("type", "Формат", formats)}${select("topic", "Тема", themes)}</div>
 <div class="kf-formats">${group("type", "Формат", formats)}</div>
 <button type="button" data-more aria-controls="kf-extra" aria-expanded="false">${icon("filter", 17)}Фильтры<span data-total hidden></span></button></div>
 <div class="kf-themes">${group("topic", "Тема", themes)}</div>
 <div class="kf-extra" id="kf-extra" hidden>${extra}</div>
 <div class="kf-bottom"><output aria-live="polite"></output><button type="button" data-clear>Сбросить</button>${select(
   "order",
   "Сортировка",
   [
     ["", courses === null ? "По программе" : "Сначала новые"],
     ["topic", "По темам"],
     ["type", "По формату"],
     ["title", "По названию"],
     ...(courses === null ? [] : [["course", "По курсам"] as Pair]),
   ],
 )}</div></form>`;
}
