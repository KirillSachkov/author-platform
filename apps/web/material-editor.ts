import type { ComponentLink } from "../../packages/contracts/club-library.js";
import type { PublishedResource } from "../../packages/contracts/resources.js";
import type { BlockBody, Draft } from "../../packages/contracts/materials.js";
import type { PublicationFact } from "../../packages/contracts/learning.js";
import type {
  Guide,
  TargetCard,
} from "../../packages/contracts/club-guides.js";
import type {
  Outline,
  lessonInfo,
} from "../../packages/contracts/programmes.js";
import type { z } from "zod";
import { authorCourse } from "./author-routes.js";
import { composeLink } from "./announcements-page.js";
import {
  backBar,
  editPage,
  field,
  option,
  authorModes,
  segment,
  select,
  toggle,
} from "./author-page.js";
import { clock } from "./cabinet-shell.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { videoForm } from "./video-form.js";

interface Used {
  title: string;
  route: string;
}
export interface MaterialEditor {
  material: Draft;
  resources?: PublishedResource[];
  components?: ComponentLink[];
  publication: z.infer<typeof lessonInfo> | undefined;
  usages: Used[];
  courses: Used[];
  variants: { id: string; block: string; filename: string }[];
  detached: { id: string; filename: string }[];
  // The programme around a lesson; a material of its own has none.
  programme: {
    id: string;
    title: string;
    version: number;
    entries: Outline;
  } | null;
  fact: PublicationFact | undefined;
  workspace: {
    guides: Guide[];
    selections: { kind: string; id: string; category: string | null }[];
    targets: TargetCard[];
  } | null;
  route: string;
  view: (body: BlockBody, material: string) => string;
}
type Block = Draft["blocks"][number];
const kinds = {
  text: "Текст",
  video: "Видеозапись",
  diagram: "Текстовая диаграмма",
  file: "Файл для скачивания",
  image: "Изображение или графика",
  interactive: "Вопрос с ответом",
  reference: "Ссылка на материал",
  resource: "Инструмент",
  clubComponent: "Компонент клуба",
};
const styles = {
  markdown: "Markdown",
  step: "Следующий шаг",
  paragraph: "Абзац",
  heading: "Заголовок",
  quote: "Важно",
  formatted: "Форматированный текст",
};
function blockLabel(body: BlockBody) {
  if (body.kind === "text")
    return {
      markdown: "текст",
      step: "шаг",
      paragraph: "текст",
      formatted: "текст",
      heading: "заголовок",
      quote: "блок «Важно»",
    }[body.style];
  return {
    video: "видео",
    diagram: "схема",
    file: "файл",
    image: body.kind === "image" && body.cover ? "обложка" : "картинка",
    interactive: "вопрос",
    reference: "ссылка",
    clubComponent: "компонент клуба",
    resource: "инструмент",
  }[body.kind];
}
function editorForm(material: string, b?: Block) {
  const body = b?.body;
  const options = (items: Record<string, string>, current: string) =>
    Object.entries(items)
      .map(([value, label]) => option(value, label, value === current))
      .join("");
  const part = (kind: string, label: string, control: string) =>
    `<label class="field" data-kind="${kind}"><span class="flab">${label}</span>${control}</label>`;
  const file = (name: string, accept = "") =>
    `<input class="inp file" type="file" name="${name}"${accept ? ` accept="${accept}"` : ""}>`;
  const picker = `<div data-kind="resource" data-placement="${body?.kind === "resource" ? body.resourceId : ""}">
  ${field("Поиск по названию или типу", '<input class="inp" type="search" data-resource-search>')}
  ${field("Опубликованный инструмент", select("resourceId", ""))}
  <p class="fine">Карточку и пояснение увидят все читатели материала. <a class="link" href="/author/resources">Управлять инструментами</a></p></div>`;
  const clubPicker = `<div data-kind="clubComponent" data-component="${body?.kind === "clubComponent" ? body.bundleId + "/" + body.componentId : ""}">
  ${field("Компонент из библиотеки клуба", select("component", ""))}
  <p class="fine">Ссылку и пояснение увидят только участники клуба. При смене версии ссылка обновится. <a class="link" href="/author/club-library">Библиотека клуба</a></p></div>`;
  const style = body?.kind === "text" ? body.style : "paragraph";
  return `<form class="blockform" data-material="${material}" data-block="${b?.id ?? ""}" data-version="${b?.version ?? 0}" data-portrait="${body?.kind === "image" ? (body.portraitAssetId ?? "") : ""}" data-asset="${body?.kind === "image" || body?.kind === "file" ? body.assetId : ""}">${field("Тип блока", select("kind", options(kinds, body?.kind ?? "text")))}${part("text", "Начертание", `${select("style", options(styles, style))}<small class="fine" data-format-help>**Жирный**, *курсив*, строка с «- » добавляет пункт списка.</small>`)}${picker}${clubPicker}${field("Текст или подпись", `<textarea class="inp big" name="text" required maxlength="16000">\n${h(body?.text ?? "")}</textarea>`)}${part("image", "Файл PNG, JPEG, WebP или SVG до 2 МБ", file("file", "image/png,image/jpeg,image/webp,image/svg+xml"))}${part("image", "Обложка карточки и видео. Скрыть в тексте", `<input type="checkbox" name="cover" ${body?.kind === "image" && body.cover ? "checked" : ""}>`)}${part("file", "Вложение до 2 МБ", file("attachment"))}${part("interactive", "Ответ", `<textarea class="inp big" name="answer">${body?.kind === "interactive" ? h(body.answer) : ""}</textarea>`)}${part("reference", "ID материала", `<input class="inp" name="target" value="${body?.kind === "reference" ? body.target : ""}">`)}<button class="btn sm acc">Сохранить блок</button></form>`;
}
function moveControls(material: Draft, b: Block) {
  const { blocks } = material;
  const index = blocks.indexOf(b);
  const move = (label: string, before: string | null) =>
    `<form data-material="${material.id}" data-block="${b.id}" data-before="${before ?? ""}"><button class="btn sm sec">${label}</button></form>`;
  const previous = blocks[index - 1];
  return (
    (previous ? move("Переместить выше", previous.id) : "") +
    (index + 1 < blocks.length
      ? move("Переместить ниже", blocks[index + 2]?.id ?? null)
      : "")
  );
}
function editorPanel(page: MaterialEditor, b: Block) {
  const { material, view } = page;
  const conflict = b.alternatives.length
    ? `<section class="card" style="margin-top: 10px"><h3 class="h2">Конфликт версий</h3><p class="fine">Сохранённые варианты. Внеси выбранный вариант в редактор блока.</p>${b.alternatives.map((alt) => `<div class="edc">${view(alt, material.id)}</div>${editorForm(material.id, { ...b, body: alt })}`).join("")}</section>`
    : "";
  const remove =
    (b.body.kind === "resource" || b.body.kind === "clubComponent") &&
    !b.alternatives.length
      ? `<form data-material="${material.id}" data-remove-resource data-block="${b.id}" data-version="${b.version}"><button class="btn sm sec">${b.body.kind === "clubComponent" ? "Убрать компонент" : "Убрать инструмент"}</button></form>`
      : "";
  const moves = moveControls(material, b) + remove;
  return `${conflict}<div class="edpanel" id="edit-${b.id}" hidden>${editorForm(material.id, b)}${moves ? `<div class="edlgb">${moves}</div>` : ""}</div>`;
}
const toggleEdit = (b: Block, cls: string, mark: string, size: number) =>
  `<button type="button" class="${cls}" data-toggle="edit-${b.id}" aria-expanded="false" aria-controls="edit-${b.id}" aria-label="Редактировать блок">${workIcon(mark, size)}</button>`;

function blockView(page: MaterialEditor, b: Block) {
  const { material, fact } = page;
  if (b.body.kind === "video") {
    const single =
      material.blocks.filter((x) => x.body.kind === "video").length === 1;
    const caption = b.body.text;
    return `<article id="${b.id}">${videoForm(material.id, b.id, b.version, {
      ...(caption === material.title ? {} : { caption }),
      ...(single && fact?.seconds ? { duration: clock(fact.seconds) } : {}),
      edit: `<button type="button" data-toggle="edit-${b.id}" aria-expanded="false" aria-controls="edit-${b.id}">Подпись и место</button>`,
    })}<button type="button" class="btn sm sec" data-add-block="resource" data-after-video="${b.id}">Добавить инструмент под видео</button><button type="button" class="btn sm sec" data-add-block="clubComponent" data-after-video="${b.id}">Добавить компонент клуба под видео</button>${editorPanel(page, b)}</article>`;
  }
  if (b.body.kind === "file") {
    const name = b.body.text;
    const extension = /\.([\p{L}\d]{1,5})$/u.exec(name)?.[1]?.toUpperCase();
    return `<div class="row" id="${b.id}"><span class="pl">${workIcon("clip", 18)}</span><a class="rt" download="${h(name)}" href="/api/v1/materials/${material.id}/assets/${b.body.assetId}"><span class="rtt">${h(name)}</span><span class="rts">${extension ? h(extension) : "Файл"}</span></a>${toggleEdit(b, "ib small", "more", 18)}</div>${editorPanel(page, b)}`;
  }
  if (b.body.kind === "clubComponent") {
    const { bundleId, componentId, text } = b.body;
    const c = page.components?.find(
      (r) => r.bundleId === bundleId && r.componentId === componentId,
    );
    return `<article class="ed" id="${b.id}"><span class="edl">Только клуб</span><div class="edc"><a class="link" href="/author/club-library${c ? "?id=" + bundleId + "&amp;version=" + c.bundleVersion : ""}">${c ? h(c.bundleTitle + " · " + c.title + " " + c.version) : "Снят с публикации · " + bundleId + "/" + componentId}</a><p>${h(text)}</p></div>${toggleEdit(b, "edp", "edit", 16)}${editorPanel(page, b)}</article>`;
  }
  if (b.body.kind === "resource") {
    const { resourceId, text } = b.body;
    const r = page.resources?.find((r) => r.id === resourceId);
    return `<article class="ed" id="${b.id}"><span class="edl">Инструмент</span><div class="edc"><a class="link" href="/author/resources?id=${resourceId}">${r ? h(r.type + " · " + r.title) : "Снят с публикации"}</a><p>${h(text)}</p></div>${toggleEdit(b, "edp", "edit", 16)}${editorPanel(page, b)}</article>`;
  }
  const callout = b.body.kind === "text" && b.body.style === "quote";
  return `<article class="ed" style="margin-top: 14px" id="${b.id}"><span class="edl">${blockLabel(b.body)}</span><div class="edc${callout ? " imp" : ""}" data-edit-block="edit-${b.id}">${page.view(b.body, material.id)}</div>${toggleEdit(b, "edp", "edit", 16)}${editorPanel(page, b)}</article>`;
}
const tools = [
  ["text:paragraph", "Абзац", "Aa"],
  ["text:heading", "Заголовок", workIcon("heading", 16)],
  ["text:formatted", "Список", workIcon("list", 16)],
  ["text:quote", "Важно", "!"],
  ["image", "Картинка", workIcon("image", 16)],
  ["video", "Видео", workIcon("video", 16)],
  ["file", "Файл", workIcon("clip", 16)],
] as const;
function toolbar() {
  return `<div class="tool" style="margin-top: 14px" role="toolbar" aria-label="Добавить блок">${tools.map(([kind, label, mark], i) => `<button type="button" data-add-block="${kind}" aria-label="Добавить: ${label.toLowerCase()}"><span${i ? "" : ' class="on"'}>${mark}</span></button>`).join("")}</div>`;
}
// Attachments in a row share one card, as the reader sees them.
function content(page: MaterialEditor, lesson: boolean) {
  const { blocks } = page.material;
  const files = (b: Block | undefined) => b?.body.kind === "file";
  let tail = blocks.length;
  while (files(blocks[tail - 1])) tail--;
  const draw = (list: Block[]) => {
    let out = "";
    for (let i = 0; i < list.length; i++) {
      const b = list[i]!;
      if (!files(b)) {
        out += blockView(page, b);
        continue;
      }
      out += `${files(list[i - 1]) ? "" : '<div class="rows" style="margin-top: 14px">'}${blockView(page, b)}${files(list[i + 1]) ? "" : "</div>"}`;
    }
    return out;
  };
  const first = blocks[0]?.body.kind === "video" ? 1 : 0;
  const head = draw(blocks.slice(0, first));
  const body = draw(blocks.slice(first, Math.max(first, tail)));
  const attached = blocks.slice(Math.max(first, tail));
  const rows = attached.length
    ? `<div class="rows"${lesson ? "" : ' style="margin-top: 14px"'}>${attached.map((b) => blockView(page, b)).join("")}</div>`
    : "";
  const choices = (page.resources ?? [])
    .map((r) => option(r.id, r.type + " · " + r.title))
    .join("");
  const components = (page.components ?? [])
    .map((c) =>
      option(
        c.bundleId + "/" + c.componentId,
        c.bundleTitle +
          " · " +
          c.title +
          " " +
          c.version +
          " · " +
          c.bundleId +
          "/" +
          c.componentId,
      ),
    )
    .join("");
  const panel = `<template id="component-choices"><select>${option("", components ? "Выбери компонент" : "Нет опубликованных компонентов")}${components}</select></template><button type="button" class="addb wide" data-add-block="clubComponent">${workIcon("plus", 16)}Добавить компонент клуба</button><template id="resource-choices"><select>${choices}</select></template><button type="button" class="addb wide" data-add-block="resource">${workIcon("plus", 16)}Добавить инструмент</button><div class="edpanel" id="new-block" hidden>${editorForm(page.material.id)}</div>`;
  const add = lesson
    ? `<button type="button" class="addb wide" style="margin-top: 12px" data-toggle="new-block" aria-expanded="false" aria-controls="new-block">${workIcon("plus", 16)}Добавить блок</button>`
    : "";
  const attachments = lesson
    ? `<div class="sh"><h2 class="h2">Файлы урока</h2></div>${rows}<button type="button" class="addb wide" style="margin-top: 10px" data-add-block="file">${workIcon("upload", 16)}Добавить файл</button>`
    : rows;
  return `${head}${toolbar()}${body}${add}${panel}${attachments}`;
}
function topics(page: MaterialEditor) {
  if (!page.publication?.released) return "";
  const current =
    page.workspace?.selections.find((s) => s.id === page.material.id)
      ?.category ??
    page.fact?.topic ??
    null;
  const list = [
    ...new Set([
      ...(page.workspace?.selections.flatMap((s) => s.category ?? []) ?? []),
      ...(current ? [current] : []),
    ]),
  ].sort((a, b) => Number(b === current) - Number(a === current));
  return list.length
    ? `<div class="field" role="group" aria-label="Тема"><span class="flab">Тема</span><div class="chips">${list.map((t) => `<button type="button" class="chip${t === current ? " on" : ""}" data-topic="${h(t)}" data-material="${page.material.id}" aria-pressed="${t === current}">${h(t)}</button>`).join("")}</div></div>`
    : "";
}
function access(page: MaterialEditor, closed: string, open: string) {
  const { publication } = page;
  if (!publication) return "";
  if (!publication.open)
    return segment(
      "open",
      "Доступ",
      [
        ["", closed],
        ["1", open],
      ],
      "",
    );
  return `<div class="field" role="group" aria-label="Доступ"><span class="flab">Доступ</span><div class="seg"><button type="submit" class="segb" form="close-lesson" aria-pressed="false">${closed}</button><span class="segb on" aria-current="true">${open}</span></div></div>`;
}
function releaseForm(page: MaterialEditor, inner: string) {
  const { publication, material } = page;
  const notice = material.blocks.some((b) => b.body.kind === "resource")
    ? `<p class="fine">Все читатели материала увидят пояснения и последние опубликованные версии прикреплённых инструментов, даже без доступа к каталогу.</p><div data-guests ${publication?.open ? "" : "hidden"}>${toggle("showResourcesToGuests", "Показывать инструменты всем, включая гостей")}</div>`
    : "";
  return publication
    ? `<form id="release-lesson" class="sideform" data-generation="${publication.generation}" data-material-id="${material.id}" data-version="${publication.version}">${inner}${notice}</form>`
    : "";
}
const telegram = toggle("notifyReaders", "Анонс в Telegram", {
  attributes:
    'aria-label="Оповестить через Telegram тех, кому доступен материал"',
});
function moduleField(page: MaterialEditor) {
  const { programme, material } = page;
  if (!programme) return "";
  const here = programme.entries.find(
    (e) =>
      "lessons" in e && e.lessons.some((l) => l.materialId === material.id),
  );
  const items = programme.entries.flatMap((e) =>
    "title" in e ? [option(e.id, e.title, e === here)] : [],
  );
  return field(
    "Модуль",
    select(
      "module",
      option("root", "Вне модулей", !here) + items.join(""),
      `data-lesson-module="${material.id}" data-course="${programme.id}"`,
    ),
  );
}
function collections(page: MaterialEditor) {
  const { workspace, material } = page;
  const published = workspace?.targets.some(
    (t) => t.kind === "material" && t.id === material.id,
  );
  const list = workspace?.guides.filter((g) => g.kind === "collection") ?? [];
  if (!published || !list.length) return "";
  const inside = list.find((g) =>
    g.draft.sections.some((s) => s.steps.some((t) => t.id === material.id)),
  );
  return field(
    "Добавить в подборку",
    `<span class="inp">${workIcon("stack", 18)}<select data-add-collection="${material.id}">${option("", "Выбери подборку", !inside)}${list.map((g) => option(g.id, g.draft.title, g === inside)).join("")}</select></span>`,
  );
}
function facts(page: MaterialEditor) {
  const { publication, material, courses, usages, variants, detached } = page;
  const id = material.id;
  const released = publication?.released ?? null;
  const state = publication
    ? `<p class="fine">${released === null ? "Ещё не опубликован" : "Опубликована версия " + released} · черновик <span data-draft-version>${publication.version}</span>. Изменение открытости и редакции затронет программы: ${courses.map((c) => h(c.title)).join(", ") || "пока нет"}.</p>`
    : "";
  const close = publication?.open
    ? `<form id="close-lesson" data-material-id="${id}" data-version="${released}" data-generation="${publication.generation}"><p class="fine">Урок открыт гостям. Прежний доступ закроет для них опубликованную редакцию.</p></form>`
    : "";
  const sync = publication?.privacyPending
    ? `<form id="sync-video-privacy" data-material-id="${id}"><p class="fine">Настройки внешнего плеера ещё не подтверждены.</p><button class="btn sm sec" style="margin-top: 8px">Повторить сверку с Kinescope</button></form>`
    : "";
  const links = released
    ? `<div class="edlgb"><a class="link" href="/lessons/${id}">Опубликованная редакция</a>${composeLink(courses.length === 1 ? (courses[0]?.route.split("/")[2] ?? "") : "", material.title, "/lessons/" + id)}</div>`
    : "";
  const choice = variants.length
    ? `<h3 class="h2">Конфликт замены видео</h3><p class="fine">Выбери запись для черновика. Публикация ждёт решения.</p>${variants.map((v) => `<button type="button" class="btn sm sec" data-choice="${v.id}" data-material="${id}" data-block="${v.block}" data-version="${publication?.version ?? 0}">Выбрать ${h(v.filename)} (${v.id.slice(0, 8)})</button>`).join("")}`
    : "";
  const removed = detached
    .map(
      (r) =>
        `<div class="row"><span class="rt"><span class="rtt">${h(r.filename)}</span></span><button type="button" class="btn sm sec" data-material="${id}" data-delete-video="${r.id}">Удалить запись из Kinescope</button></div>`,
    )
    .join("");
  const places = usages
    .map(
      (u) =>
        `<a class="row" href="${h(u.route)}"><span class="rt"><span class="rtt">${h(u.title)}</span></span>${workIcon("chev", 18)}</a>`,
    )
    .join("");
  return `<section class="card facts2">${publication ? '<h2 class="h2">Публикация урока</h2>' : ""}${state}${close}${sync}${links}${choice}${removed}<h3 class="h2">Места использования</h3>${places ? `<div>${places}</div>` : '<p class="fine">Материал пока нигде не используется.</p>'}<p class="fine">ID ${id}</p></section>`;
}
export function materialEditor(page: MaterialEditor) {
  const { material, publication, programme } = page;
  const lesson = Boolean(programme);
  const released = publication?.released ?? null;
  const saved =
    publication && released === publication.version
      ? "опубликовано"
      : "черновик";
  const name = `<h1 class="sr">${h(material.title)}</h1><form class="field"${lesson ? "" : ' style="margin-top: 16px"'}${publication ? ` id="rename-material" data-rename data-material="${material.id}" data-version="${publication.version}"` : ""}><label class="flab" for="material-title">${lesson ? "Название урока" : "Название"}</label><input class="inp" style="font-size: 18px; font-weight: 700" id="material-title" name="title" required maxlength="200" value="${h(material.title)}"${publication ? " data-dirty" : " readonly"}><button class="btn sm sec" data-when-dirty hidden>Сохранить название</button></form>`;
  const publish = (cls: string, label = "Опубликовать") =>
    publication
      ? `<button type="submit" class="btn ${cls}" form="release-lesson">${label}</button>`
      : "";
  const side = lesson
    ? `<div class="card" style="display: flex; flex-direction: column; gap: 14px"><h2 class="h2">Настройки урока</h2>${moduleField(page)}${releaseForm(page, access(page, "Как у курса", "Открыт всем") + topics(page) + telegram)}</div>`
    : `<div class="card" style="display: flex; flex-direction: column; gap: 14px"><h2 class="h2">Публикация</h2>${releaseForm(page, access(page, page.workspace?.selections.some((s) => s.id === material.id) ? "Клуб" : "По доступу", "Всем") + topics(page) + collections(page) + telegram)}${publish("acc")}<button type="button" class="btn line" data-save-draft>Сохранить черновик</button></div>`;
  const leading = material.blocks[0]?.body.kind;
  const type = leading === "video" || leading === "file" ? leading : "text";
  const types = [
    ["video", "Видео", "video"],
    ["text", "Текст", "text"],
    ["file", "Файл", "clip"],
  ]
    .map(
      ([kind, label, mark]) =>
        `<button type="button" class="segb${kind === type ? " on" : ""}" aria-pressed="${kind === type}" data-add-block="${kind === "text" ? "text:paragraph" : kind}">${workIcon(mark!, 16)} ${label}</button>`,
    )
    .join("");
  const top = programme
    ? backBar(
        "Программа",
        authorCourse(programme.id),
        `<span class="mono mut hide-m" data-draft-state style="margin-right: 8px">${saved === "черновик" ? "сохранено · черновик" : saved}</span>${authorModes(page.route, false)}${publish("sm acc")}`,
      )
    : backBar(
        released === null ? "Новый материал" : "Материал",
        "/author/materials",
        `${authorModes(page.route, false)}<span class="mono mut hide-m" data-draft-state>${saved}</span>`,
        "close",
      );
  const main = `${lesson ? "" : `<div class="seg types" style="max-width: 460px" role="group" aria-label="Добавить содержание">${types}</div>`}${name}${content(page, lesson)}`;
  return editPage({
    title: material.title,
    active: lesson ? "content" : "materials",
    body: `${top}<div class="pg"><div class="two"><div>${main}</div><div class="aside edside">${side}${facts(page)}</div></div></div>`,
  });
}
