import { cabinetHead, cabinetNavigation } from "./cabinet-shell.js";
import { escapeHtml as h } from "./html.js";

export function authorPage(title: string, content: string, controls = "") {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)}</title>${cabinetHead}<body class="cabinet-home author-workspace">${cabinetNavigation("Курсы")}<main><nav class="author-links" aria-label="Раздел автора"><a href="/author">Раздел автора</a><a href="/author/materials">Контент</a><a href="/courses">Программы</a></nav><header class="author-bar"><strong>Режим автора</strong>${controls}</header><h1>${h(title)}</h1>${content}<p role="status" aria-live="polite"></p></main><script type="module" src="/materials.js"></script><script type="module" src="/programmes.js"></script><script type="module" src="/video-client.js"></script></body></html>`;
}

export function authorModes(route: string, preview: boolean) {
  return `<nav aria-label="Отображение черновика"><a href="${h(route)}?edit=1" ${preview ? "" : 'aria-current="page"'}>Правка</a><a href="${h(route)}?preview=1" ${preview ? 'aria-current="page"' : ""}>Как ученик</a></nav>`;
}

export function renameForm(
  title: string,
  material?: { id: string; version: number },
) {
  const attributes = material
    ? `data-rename data-material="${material.id}" data-version="${material.version}"`
    : 'id="rename-programme"';
  return `<details><summary>Изменить название</summary><form ${attributes}><label>Название <input required maxlength="200" name="title" value="${h(title)}"></label><button>Сохранить название</button></form></details>`;
}

export function previewBar(route: string) {
  return `<header class="author-bar"><strong>Режим автора</strong><span>Предпросмотр черновика</span>${authorModes(route, true)}</header>`;
}
