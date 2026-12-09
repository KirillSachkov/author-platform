import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { workPage } from "./work-shell.js";

// Every page of the author's mode shares the same scripts and menu.
export function editPage(page: {
  title: string;
  active: "overview" | "content" | "materials" | "club" | "lives";
  body: string;
  scripts?: string[];
  // Only the programme keeps the tabs on a phone.
  tabs?: boolean;
}) {
  return workPage({
    title: page.title,
    kind: "edit",
    active: page.active,
    body:
      page.body +
      '<p class="estat" role="status" data-editor-status aria-live="polite"></p>',
    ...(page.tabs ? {} : { bottom: "" }),
    scripts: [
      "/edit.js",
      ...(page.scripts ?? [
        "/materials.js",
        "/programmes.js",
        "/video-client.js",
      ]),
    ],
  });
}

export function authorModes(route: string, preview: boolean) {
  const mode = (label: string, query: string, on: boolean) =>
    `<a class="segb${on ? " on" : ""}" href="${h(route + query)}"${on ? ' aria-current="page"' : ""}>${label}</a>`;
  return `<nav class="seg" aria-label="Отображение черновика">${mode("Правка", "", !preview)}${mode("Как ученик", "?preview=1", preview)}</nav>`;
}
// One line over an editor: the way back, the state of the draft and its actions.
export function editorBar(
  back: { label: string; route: string },
  state: string,
  actions: string,
) {
  return `<div class="ebar"><a class="ebk" href="${h(back.route)}">${workIcon("back", 18)}${h(back.label)}</a><span class="mono mut">${state}</span>${actions}</div>`;
}
// The reader's own page under the author's bar.
export function previewBar(route: string) {
  return `<div class="abar">${workIcon("eye", 16)}<span>Режим автора</span><span class="sr">Предпросмотр черновика</span>${authorModes(route, true)}</div>`;
}
export function backBar(
  label: string,
  route: string,
  aside = "",
  mark: "back" | "close" = "back",
) {
  const control =
    mark === "back"
      ? `<a class="back-link" href="${h(route)}">${workIcon(mark, 18)}<span>${h(label)}</span></a>`
      : `<a class="ib" href="${h(route)}" aria-label="Закрыть">${workIcon(mark, 22)}</a><span class="tt">${h(label)}</span>`;
  return `<div class="cbar">${control}${aside}</div>`;
}
// Use the same switch for previews built from unsaved form values.
export function inlineAuthorModes() {
  return `<div class="seg" role="group" aria-label="Отображение черновика"><button type="button" class="segb on" data-edit-mode="edit" aria-pressed="true">Правка</button><button type="button" class="segb" data-edit-mode="preview" aria-pressed="false">Как ученик</button></div>`;
}

export function field(label: string, control: string, style = "") {
  return `<label class="field"${style ? ` style="${style}"` : ""}><span class="flab">${label}</span>${control}</label>`;
}
export const chevron = `<span style="margin-left: auto">${workIcon("down", 16)}</span>`;
// A text that starts as one line and grows with its content.
export function growing(attributes: string, value = "") {
  return `<span class="inp grow"><textarea rows="1" ${attributes}>${h(value)}</textarea></span>`;
}
export function select(name: string, options: string, attributes = "") {
  return `<span class="inp"><select name="${name}" ${attributes}>${options}</select>${chevron}</span>`;
}
export function option(value: string, label: string, selected = false) {
  return `<option value="${value}"${selected ? " selected" : ""}>${h(label)}</option>`;
}
export function toggle(
  name: string,
  title: string,
  options: { note?: string; checked?: boolean; attributes?: string } = {},
) {
  return `<label class="row" style="border: 0; padding: 0; min-height: 0"><span class="rt"><span class="rtt">${title}</span>${options.note ? `<span class="rts">${options.note}</span>` : ""}</span><input class="sw" type="checkbox" role="switch" name="${name}"${options.checked ? " checked" : ""} ${options.attributes ?? ""}></label>`;
}
// A choice between a few values; `choices` holds value and caption.
export function segment(
  name: string,
  label: string,
  choices: [string, string][],
  current: string,
) {
  return `<fieldset class="field"><legend class="flab">${label}</legend><div class="seg">${choices
    .map(
      ([value, caption]) =>
        `<label class="segb"><input class="sr" type="radio" name="${name}" value="${value}"${value === current ? " checked" : ""}${current ? "" : " required"}>${caption}</label>`,
    )
    .join("")}</div></fieldset>`;
}
export function menu(label: string, items: string) {
  return `<details class="menu"><summary class="ib" style="width: 32px" aria-label="${h(label)}">${workIcon("more", 18)}</summary><div class="menub">${items}</div></details>`;
}
export function handle(label: string) {
  return `<span class="hdl" role="button" tabindex="0" data-handle aria-label="${h(`Переместить «${label}» стрелками вверх и вниз`)}">${workIcon("drag", 18)}</span>`;
}
export function dialog(id: string, title: string, body: string) {
  return `<dialog class="edlg" id="${id}" aria-labelledby="${id}-title"><div class="edlgh"><h2 class="h2" id="${id}-title">${title}</h2><button type="button" class="ib" data-close-dialog aria-label="Закрыть">${workIcon("close")}</button></div>${body}</dialog>`;
}
export function opener(
  id: string,
  icon: string,
  label: string,
  attributes = "",
) {
  return `<button type="button" class="addb" data-open-dialog="${id}" ${attributes}>${workIcon(icon, 16)}${label}</button>`;
}

// The name of a programme or a guide is edited where the reader sees it.
export function titleField(title: string, style = "") {
  return `<h1 class="h1" data-value="${h(title)}"${style ? ` style="${style}"` : ""}><textarea name="title" rows="1" maxlength="200" required aria-label="Название" data-dirty>${h(title)}</textarea></h1>`;
}
export const saveTitle =
  '<button class="btn sm sec" style="margin-top: 8px" data-when-dirty hidden>Сохранить название</button>';
