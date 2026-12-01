import { menu } from "./author-page.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export function videoForm(
  material: string,
  block: string,
  version: number,
  view: { caption?: string; duration?: string; edit?: string } = {},
) {
  const action = (name: string, label: string) =>
    `<button type="button" class="btn sm sec" data-${name} disabled>${label}</button>`;
  return `<section data-video="${block}" data-lesson="${material}" data-version="${version}" aria-label="Видео"><div class="sh"><h2 class="h2">Видео${view.caption ? `<span class="mut"> · ${h(view.caption)}</span>` : ""}</h2><button type="button" class="link" data-replace disabled>Заменить</button></div><div class="vbox" data-frame><button type="button" class="vplayb" data-preview disabled aria-label="Предпросмотр">${workIcon("play", 22)}</button>${view.duration ? `<span class="mono vlen">${view.duration}</span>` : ""}<span class="badge ok vst" data-video-ready hidden>Загружено</span></div><div style="display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap"><label class="btn sm sec">${workIcon("video", 16)}Исходная запись<input class="sr" type="file" accept="video/*"></label><button type="button" class="btn sm sec" data-start>Загрузить</button>${action("pause", "Пауза")}${menu("Действия с видео", `<button type="button" data-check>Сверить с Kinescope</button>${view.edit ?? ""}<button type="button" data-detach disabled>Убрать видеоблок из черновика</button>`)}</div><p class="fine" style="margin-top: 8px" aria-live="polite">Запрашиваем состояние записи…</p></section>`;
}
