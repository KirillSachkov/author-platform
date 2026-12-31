import { withoutPersonalLinks } from "./delivery-text.js";
import {
  agentText,
  resourceTypes,
  type PublishedResource,
  type ResourceCard,
} from "../../packages/contracts/resources.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
const symbols: Record<ResourceCard["type"], string> = {
  CLI: "M5 6l6 6-6 6m8 0h6",
  MCP: "M2 5h20v14H2zM2 10h20M6 7.5h.1M9 7.5h.1M11 13l6 2-3 1-1 3z",
  Приложение: "M7 6l-6 6 6 6M17 6l6 6-6 6M14 4l-4 16",
  Библиотека: "M4 20L20 4M12 20l8-8",
  Скиллы: "M12 2L2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10",
  Видео: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M10 8l6 4-6 4z",
  Книга: "M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15",
  Сайт: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18",
  Репозиторий: "M3 5h7l3 3h8v12H3z",
  Шаблон: "M4 3h16v18H4zM4 9h16M10 9v12",
};
function line(d: string, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
}
const copy = line("M9 9h12v12H9zM15 5V3H3v12h2", 16);
export function resourceTile(
  r: PublishedResource & { saved?: boolean },
  placement: string,
  topic = "",
  note = "",
) {
  const url = h(r.url ?? ""),
    name = h(r.title);
  const link = `href="${url}" target="_blank" rel="noopener noreferrer"`;
  const glyph = `<span class="rs-icon tone-${resourceTypes.indexOf(r.type) % 6}">${line(symbols[r.type], 21)}</span>`;
  const mark =
    r.saved === undefined
      ? ""
      : `<button type="button" class="rs-mark" data-rs="save" aria-pressed="${r.saved}" aria-label="${r.saved ? "Убрать из закладок" : "В закладки"} · ${name}">${icon("mark", 18)}</button>`;
  const meta = r.topics.includes("Инструменты автора")
    ? "<em>От автора</em>"
    : (r.topics.find((t) => t === topic) ?? r.topics[0]);
  const tip = r.tip
    ? `<button class="rs-help" data-rs="tip" aria-label="Совет Кирилла · ${name}" aria-expanded="false" aria-controls="tip-${placement}">${line("M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v6m0 4h.01", 19)}</button>
<div popover="auto" id="tip-${placement}" class="rs-tip"><div><b>Совет Кирилла</b><button popovertarget="tip-${placement}" popovertargetaction="hide" aria-label="Закрыть совет">${icon("cross", 16)}</button></div><p>${h(r.tip)}</p></div>`
    : "";
  const template = r.type === "Шаблон" && !!r.example;
  const source = r.url ? h(new URL(r.url).hostname) : "Пример в карточке";
  const title = url ? `<a ${link}>${name}</a>` : name;
  const label = template ? "Скопировать пример" : "Скопировать для агента";
  const preview = template ? "Готовый пример" : "Текст для агента";
  return `<article class="rs-card" data-resource="${r.id}" data-url="${url}">
<div class="rs-head">${glyph}<div><h3>${title}</h3><small>${r.type} · ${meta} · ${source}</small></div>${mark}</div>
${note ? `<p class="rs-note">${h(note)}</p>` : ""}<p>${h(r.description)}</p><footer><div class="rs-copy"><button data-rs="copy" aria-label="${label} · ${name}">${copy}${template ? "Скопировать пример" : "Скопировать"}</button><button data-rs="preview" aria-label="Посмотреть ${preview.toLowerCase()} · ${name}" aria-haspopup="dialog">${icon("down", 15)}</button></div>${tip}</footer>
<dialog class="rs-dialog" aria-label="Ресурс · ${name}"><div class="rs-inner">
<div class="rs-row"><b>${r.type}</b><button data-rs="close" aria-label="Закрыть">${icon("cross", 20)}</button></div>
<div class="rs-head">${glyph}<div><h3>${title}</h3><small>${url || source}</small></div>${mark}</div>
<p>${h(r.description)}</p>${template && r.instruction ? `<p class="rs-note">${h(r.instruction)}</p>` : ""}<div class="rs-row"><h3>${preview}</h3>${url ? `<button data-rs="link">${icon("clip", 16)} Только ссылку</button>` : ""}</div>
<div class="rs-text" tabindex="0">${h(agentText(r))}</div>
<button data-rs="copy">${copy}${label}</button>${url ? `<a ${link}>${source === "github.com" ? "Открыть на GitHub" : "Открыть источник"} ↗</a>` : ""}
<div role="status"></div></div></dialog></article>`;
}

export function resourceBundle(
  placements: { resource: PublishedResource; note: string }[],
) {
  if (placements.length < 2) return "";
  const text = [
    "Это справочные материалы. Сначала уточни, какой шаг я хочу повторить. Выполняй только запрошенный шаг. Не запускай команды, не устанавливай инструменты и не меняй файлы без моего согласия.",
    ...placements.map(({ resource, note }, index) =>
      [
        `## ${index + 1}. ${resource.title} · ${resource.type}`,
        "Когда применять – " + note,
        ...(resource.example
          ? [
              resource.url,
              resource.instruction,
              resource.tip && "Совет автора – " + resource.tip,
              "Пример для адаптации",
            ].filter(Boolean)
          : ["Инструкция на случай, если я попрошу применить этот ресурс"]),
        agentText(resource),
      ].join("\n\n"),
    ),
  ].join("\n\n");
  return `<section class="rs-bundle"><button type="button" class="btn btn-acc" data-copy-resources>Всё для агента</button><small>Пояснения и инструкции ко всем ресурсам материала</small><textarea hidden readonly rows="10" aria-label="Все инструкции" data-resource-bundle>${h(withoutPersonalLinks(text))}</textarea></section>`;
}
