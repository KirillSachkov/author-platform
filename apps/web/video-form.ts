import { menu } from "./author-page.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

function annotationPanel() {
  return `<section class="edpanel" data-annotations hidden>
  <h3 class="h2" data-annotation-title></h3>
  <div data-chapter-fields hidden>
    <div data-chapter-list></div>
    <button type="button" class="btn sm sec" data-add-chapter>Добавить главу</button>
    <button type="button" class="btn sm sec" data-published-source>Открыть опубликованную запись</button>
    <div data-published-frame></div>
    <label class="btn sm sec">Открыть исходник для разметки<input class="sr" type="file" accept="video/*" data-local-source></label>
    <video controls playsinline hidden style="width:100%" data-local-video></video>
    <button type="button" class="btn sm sec" hidden data-current-chapter>Глава на текущей позиции</button>
  </div>
  <div data-track-fields hidden>
    <div data-track-list></div>
    <label class="field"><span class="flab">Язык дорожки</span><input class="inp" data-language value="ru" maxlength="35"></label>
    <label class="btn sm sec">Добавить или заменить WebVTT<input class="sr" type="file" accept=".vtt,text/vtt" data-track-file></label>
  </div>
  <p class="fine" role="status" data-annotation-status></p>
  <button type="button" class="btn sm acc" data-save-annotations>Сохранить черновик</button>
  <button type="button" class="btn sm sec" data-cancel-annotations>Отмена</button>
  </section>`;
}
export function videoForm(
  material: string,
  block: string,
  version: number,
  view: { caption?: string; duration?: string; edit?: string } = {},
) {
  const action = (name: string, label: string) =>
    `<button type="button" class="btn sm sec" data-${name} disabled>${label}</button>`;
  return `<section data-video="${block}" data-lesson="${material}" data-version="${version}" aria-label="Видео"><div class="sh"><h2 class="h2">Видео${view.caption ? `<span class="mut"> · ${h(view.caption)}</span>` : ""}</h2><button type="button" class="link" data-replace disabled>Заменить</button></div><div class="vbox" data-frame><button type="button" class="vplayb" data-preview disabled aria-label="Предпросмотр">${workIcon("play", 22)}</button>${view.duration ? `<span class="mono vlen">${view.duration}</span>` : ""}<span class="badge ok vst" data-video-ready hidden>Загружено</span></div><div style="display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap"><label class="btn sm sec">${workIcon("video", 16)}Исходная запись<input class="sr" type="file" accept="video/*"></label><button type="button" class="btn sm sec" data-start>Загрузить</button>${action("pause", "Пауза")}<button type="button" class="btn sm sec" data-annotation="tracks">Субтитры</button><button type="button" class="btn sm sec" data-annotation="chapters">Главы</button>${menu("Действия с видео", `<button type="button" data-check>Сверить с Kinescope</button>${view.edit ?? ""}<button type="button" data-detach disabled>Убрать видеоблок из черновика</button>`)}</div><p class="fine" style="margin-top: 8px" aria-live="polite">Запрашиваем состояние записи…</p>${annotationPanel()}</section>`;
}
