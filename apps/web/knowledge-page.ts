import { fallbackCover } from "./catalogue-cover.js";
import { collectionArt } from "../../packages/contracts/club-guides.js";
import { readerPreview } from "./reader-preview.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import type { ReaderGuide } from "../../packages/contracts/club-guides.js";
import type { LiveItem } from "../../packages/contracts/live.js";
import {
  knowledgeView,
  type KnowledgeCard,
} from "../../packages/contracts/learning.js";
import {
  cabinetPage,
  hero,
  isMember,
  isPublic,
  knowledgeMenu,
} from "./cabinet-shell.js";
import {
  previewTile,
  kindLabel,
  materialCard,
  materialsCount,
  row,
} from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { nextSession, shortTime } from "./live-page.js";

const pageSize = 18;
const filters = ["q", "filter", "topic", "type", "course", "access", "order"];
export interface BotFile {
  title: string;
  content: string;
  id?: string | undefined;
  source?: string | null | undefined;
}
const address = (params: URLSearchParams, changes: Record<string, string>) => {
  const url = new URLSearchParams();
  for (const key of filters) {
    const value = changes[key] ?? params.get(key) ?? "";
    if (value) url.set(key, value);
  }
  if (changes.pages) url.set("pages", changes.pages);
  const query = url.toString();
  return "/courses/library" + (query ? "?" + query : "");
};
const route = (params: URLSearchParams, changes: Record<string, string>) =>
  h(address(params, changes));
export function collectionCover(guide: ReaderGuide) {
  const designs = collectionArt.options;
  const key =
    guide.cover ?? designs[parseInt(guide.id.slice(-8), 16) % designs.length];
  const svg = artwork("colcov-" + key);
  // Fill the extra space in wide shelves with the artwork's own background.
  const background =
    /<rect [^>]*fill="(#[0-9a-f]{6})"/i.exec(svg)?.[1] ?? "transparent";
  return svg.replace(
    "<svg ",
    `<svg data-collection-cover="${key}" style="background:${background}" `,
  );
}
export function collectionSize(guide: ReaderGuide) {
  return guide.sections.reduce((n, s) => n + s.steps.length, 0);
}
function collectionCard(guide: ReaderGuide, stack = false) {
  if (stack)
    return `<a class="colc" href="/club/collections/${guide.id}"><span class="deck" aria-hidden="true"><span class="colcov">${collectionCover(guide)}</span></span><span class="colb"><span class="colt">${h(guide.title)}</span></span></a>`;
  return `<a class="colc" href="/club/collections/${guide.id}"><span class="colcov" aria-hidden="true">${collectionCover(guide)}</span><span class="colb"><span class="colt">${h(guide.title)}</span><span class="cols">${materialsCount(collectionSize(guide))}</span></span></a>`;
}
export function collectionsPage(cabinet: Cabinet, guides: ReaderGuide[]) {
  const collections = guides.filter((g) => g.kind === "collection");
  return cabinetPage({
    title: "Подборки",
    cabinet,
    section: "knowledge",
    menu: knowledgeMenu(cabinet, "collections"),
    body: `<div class="page${readerPreview ? " kp" : ""}">${hero("Подборки", cabinet)}${collections.length ? `${readerPreview ? `<section class="kf-sets"><div>${collections.map((g) => `<div class="kc-item">${collectionCard(g, true)}</div>`).join("")}</div></section>` : `<div class="collection-grid">${collections.map((g) => collectionCard(g)).join("")}</div>`}` : '<p class="empty">Пока нет доступных подборок</p>'}</div>`,
  });
}
const day = (value: string) =>
  new Date(value).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" });
// What gave the reader this material, with its term.
export function receipt(card: KnowledgeCard) {
  return card.received
    .map(
      (g) =>
        (g.source === "Личная выдача"
          ? g.source
          : "Получено в боте · " + h(g.source)) +
        (g.expires
          ? (g.active ? " · до " : " · срок истёк ") + day(g.expires)
          : " · бессрочно"),
    )
    .join("<br>");
}
function fileCard(file: BotFile) {
  const extension = "TXT";
  if (readerPreview)
    return `<a class="kc" ${file.id ? `id="file-${h(file.id)}"` : ""} download="${h(file.title)}.txt" href="data:text/plain;charset=utf-8;base64,${Buffer.from(file.content).toString("base64")}">${previewTile(h(file.title), "Файл · TXT", fallbackCover(file.title, file.id ?? file.title, "file"), "download")}</a>`;
  return `<div class="fcard"${file.id ? ` id="file-${h(file.id)}"` : ""}><span class="catalogue-art">${fallbackCover(file.title, file.id ?? file.title, "file")}<span class="catalogue-kind">Файл · ${extension}</span></span><span class="fbody"><span class="mtitle">${h(file.title)}</span><span class="mmeta"><span>Шаблон</span></span><span class="mmeta"><span class="src">${file.source ? "Получен в боте · " + h(file.source) : "Получен в боте"}</span></span></span><a class="dl" download="${h(file.title)}.txt" aria-label="Скачать файл «${h(file.title)}»" href="data:text/plain;charset=utf-8;base64,${Buffer.from(file.content).toString("base64")}">${icon("download")}</a></div>`;
}
export interface KnowledgeData {
  cabinet: Cabinet;
  view: unknown;
  params: URLSearchParams;
  files: BotFile[];
  history: { id: string; route: NonNullable<KnowledgeCard["route"]> }[];
  guides: ReaderGuide[];
  lives: LiveItem[];
}
type Pair = [string, string];
const stateOptions: Pair[] = [
  ["", "Все"],
  ["new", "Новые"],
  ["started", "Начатые видео"],
];
const durationOptions: Pair[] = [
  ["", "Любое"],
  ["short", "До 5 минут"],
  ["long", "Больше 5 минут"],
];
function libraryTools(
  params: URLSearchParams,
  topics: string[],
  courses: [string, string][],
  types: [string, string][],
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
    row("state", "Просмотр", stateOptions) +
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
     ["", "Сначала новые"],
     ["topic", "По темам"],
     ["type", "По формату"],
     ["title", "По названию"],
     ["course", "По курсам"],
   ],
 )}</div></form>`;
}
export function knowledgePage(data: KnowledgeData) {
  const { cabinet, guides } = data;
  const params = new URLSearchParams(data.params);
  for (const [key, choices] of Object.entries({
    state: stateOptions,
    duration: durationOptions,
  })) {
    if (!choices.some(([id]) => id === params.get(key))) params.delete(key);
  }
  const collections = guides.filter((g) => g.kind === "collection");
  const parsed = knowledgeView.safeParse(data.view);
  const get = (key: string) => params.get(key) ?? "";
  const q = get("q");
  const filter = get("filter");
  const topic = get("topic");
  const type = get("type");
  const course = get("course");
  const access = get("access");
  const order = get("order");
  const member = isMember(cabinet);
  const routes = new Map(data.history.map((item) => [item.id, item.route]));
  const all = parsed.success
    ? parsed.data.cards.map((card) => {
        const seen = routes.get(card.id);
        return {
          ...card,
          route:
            card.route && seen?.startsWith(card.route + "#video-")
              ? seen
              : card.route,
        };
      })
    : [];
  const topics = parsed.success ? parsed.data.topics : [];
  const courses = (parsed.success ? parsed.data.programmes : []).map(
    (c): [string, string] => [c.id, c.title],
  );
  const scope = courses.find(([id]) => id === course);
  const cards = all
    .filter(
      (c) =>
        (filter !== "live" || c.live) &&
        (!topic || c.fact?.topic === topic) &&
        (!type || c.fact?.kind === type) &&
        (!course || c.courses.some((item) => item.id === course)) &&
        (!access || (access === "open" ? c.open : c.route !== null)),
    )
    .sort((a, b) =>
      order === "course"
        ? (a.courses[0]?.title ?? "").localeCompare(
            b.courses[0]?.title ?? "",
            "ru",
          )
        : (b.fact?.publishedAt ?? "").localeCompare(a.fact?.publishedAt ?? ""),
    );
  const files =
    filter === "live" ||
    topic ||
    course ||
    access === "open" ||
    (type && type !== "file")
      ? []
      : data.files;
  const demo =
    readerPreview &&
    parsed.success &&
    !filter &&
    (!topic || topic === "Звук") &&
    !course &&
    access !== "open" &&
    (!type || type === "video") &&
    "как меняется высота звука".includes(q.trim().toLowerCase())
      ? `<a class="kc" data-demo href="/cards-prototype.mp4">${previewTile("Как меняется высота звука", "Видео · 0:08 · Демо", fallbackCover("Высота звука", "demo", "video"), "play")}</a>`
      : "";
  const count = cards.length + files.length + Number(!!demo);
  const types: [string, string][] = [
    ["", "Все"],
    ["video", "Видео"],
    ["text", "Тексты"],
    ["file", "Шаблоны и файлы"],
  ];
  const active: [string, string][] = [];
  const typeName = types.find(([key]) => key && key === type);
  if (typeName) active.push(["Тип: " + typeName[1], "type"]);
  if (access)
    active.push([access === "open" ? "Бесплатные" : "Доступные мне", "access"]);
  if (filter === "mine") active.push(["Мои материалы", "filter"]);
  if (filter === "received") active.push(["Полученные", "filter"]);
  if (filter === "live") active.push(["Записи эфиров", "filter"]);
  const marked = [type, access, course].filter(Boolean).length;
  const plain =
    (isPublic(cabinet) || readerPreview) &&
    parsed.success &&
    !q &&
    !topic &&
    !marked &&
    !filter &&
    collections.length;
  const pins = !isPublic(cabinet)
    ? ""
    : (member && cabinet.navigator
        ? `<a class="npin" href="/club/navigation?from=knowledge" style="margin: 2px 0 12px"><span class="npi">${icon("compass")}</span><span class="rt"><span class="npt">Навигация</span></span>${icon("chevron", 18)}</a>`
        : "") +
      (() => {
        const next = nextSession(data.lives);
        return next && !course
          ? `<a class="lstrip" href="/courses/live?from=knowledge" style="margin: -2px 0 12px"><span class="ic ic-gold">${icon("radio")}</span><span class="rt"><span class="rtitle">Эфиры</span><span class="rsub">${shortTime(next.at)}</span></span>${icon("chevron", 18)}</a>`
          : "";
      })();

  const chip = (
    key: string,
    value: string,
    current: string,
    label: string,
    cls: string,
  ) =>
    `<a class="${cls}${current === value ? " on" : ""}" data-choice="${h(key + ":" + value)}" href="${route(params, { [key]: value })}"${current === value ? ' aria-current="true"' : ""}>${h(label)}</a>`;
  const hidden = filters
    .filter((key) => key !== "q" && get(key))
    .map((key) => `<input type="hidden" name="${key}" value="${h(get(key))}">`)
    .join("");
  const shown = Math.max(1, Number(params.get("pages")) || 1) * pageSize;
  const feed = cards
    .slice(0, Math.max(0, shown - files.length))
    .map((card) => {
      const body = materialCard(card);
      if (card.route) return body;
      return `<div class="expired">${body}<p class="fine">${receipt(card)}</p>${card.repeat ? `<a class="btn sm btn-sec" href="${h(card.repeat)}">Получить снова в боте</a>` : ""}</div>`;
    })
    .join("");
  const topicSheet = topics.length
    ? `<button type="button" class="scrim" data-scrim="topics" data-close-sheet aria-label="Закрыть темы" hidden></button><div class="sheet" id="topics" role="dialog" aria-modal="true" aria-label="Темы" hidden><div class="shd"><span class="h2">Темы</span><button type="button" class="link" data-close-sheet>Закрыть</button></div><div class="shbody">${topics.length > 6 ? '<input type="search" class="search" aria-label="Найти тему" placeholder="Найти тему" data-topic-query>' : ""}${chip("topic", "", topic, "Все темы", "topic-option")}${topics.map((t) => chip("topic", t, topic, t, "topic-option")).join("")}</div></div>`
    : "";
  const choices = `<div class="catalog-options"><div class="seg">${types
    .slice(0, readerPreview ? 4 : 3)
    .map(([key, label]) =>
      chip("type", key, type, key === "file" ? "Файлы" : label, "segb"),
    )
    .join(
      "",
    )}</div>${topics.length ? `<button type="button" class="pillb" data-open-sheet="topics" aria-haspopup="dialog">${h(topic || "Все темы")}${icon("down", 16)}</button>` : ""}</div>`;
  const find = `<div class="k-find"><form class="srow" action="/courses/library" role="search"><div class="searchw">${icon("search")}<input class="search" type="search" name="q" value="${h(q)}" placeholder="${scope ? "Найти в курсе" : "Найти в знаниях"}" aria-label="Поиск по знаниям"></div>${hidden}<button type="button" class="fbtn" aria-label="Фильтры" data-open-sheet="filters">${icon("filter")}${marked ? `<span class="nbadge">${marked}</span>` : ""}</button></form>${scope ? `<div class="scoperow"><span class="scope">Курс «${h(scope[1])}»<a class="scx" aria-label="Искать во всех материалах" href="${route(params, { course: "" })}">${icon("cross", 14)}</a></span></div>` : ""}${choices}${active.length ? `<div class="active">${active.map(([label, key]) => `<a class="fchip" href="${route(params, { [key]: "" })}">${h(label)}${icon("cross", 18)}</a>`).join("")}</div>` : ""}</div>`;
  const errors =
    '<div class="errcard" role="alert"><div class="bt">Не удалось загрузить материалы</div><a class="btn btn-pri" href="">Повторить</a></div>';
  const shelf = plain
    ? `<div class="k-cols" id="collections"><div class="sechead"><h2 class="h2">Подборки</h2><span class="mono mutc">${collections.length}</span></div><div class="cshelf">${collections.map((g) => collectionCard(g)).join("")}</div></div>`
    : "";
  const list = `<div class="k-feed" id="materials"><div class="count"><span class="mono">${materialsCount(count)}</span><a class="mono sortb" href="${route(params, { order: order === "course" ? "" : "course" })}">${order === "course" ? "По курсам" : "Сначала новые"}${icon("sort", 14)}</a></div><div class="feed">${demo}${files.map(fileCard).join("")}${feed}</div>${count > shown ? `<a class="btn btn-line" style="margin-top: 18px" href="${route(params, { pages: String(Math.floor(shown / pageSize) + 1) })}">Показать ещё</a>` : ""}${count ? "" : `<p class="empty">${q || topic || marked ? "Ничего не нашлось" : "Здесь пока нет материалов"}</p>`}</div>`;
  const sheet = `<button type="button" class="scrim" data-scrim="filters" data-close-sheet aria-label="Закрыть фильтры" hidden></button><div class="sheet" id="filters" role="dialog" aria-modal="true" aria-label="Фильтры материалов" hidden data-filters><div class="grab"></div><div class="shd"><span class="h2">Фильтры</span><a class="link" style="padding: 0 10px" href="${filter === "saved" ? "/courses/library?filter=saved" : "/courses/library"}">Сбросить</a></div><div class="shbody"><div class="fs"><div class="fl">Тип</div><div class="fchips">${types.map(([key, label]) => chip("type", key, type, label, "fcb")).join("")}</div></div>${courses.length ? `<div class="fs"><div class="fl">Курс</div><div class="fchips">${chip("course", "", course, "Все", "fcb")}${courses.map(([id, title]) => chip("course", id, course, title, "fcb")).join("")}</div></div>` : ""}<div class="fs"><div class="fl">Доступ</div><div class="seg">${chip("access", "", access, "Все", "segb")}${chip("access", "mine", access, "Доступные мне", "segb")}${chip("access", "open", access, "Бесплатные", "segb")}</div></div>${filter === "saved" ? "" : `<div class="fs"><div class="fl">Мои материалы</div><div class="seg">${chip("filter", "", filter, "Все", "segb")}${chip("filter", "received", filter, "Полученные", "segb")}</div></div>`}</div><div class="foot"><button type="button" class="btn btn-pri" data-choice="show" data-close-sheet>Показать ${materialsCount(count)}</button></div></div>`;
  const title =
    filter === "saved"
      ? readerPreview
        ? "Закладки"
        : "Сохранённое"
      : "Знания";
  if (readerPreview && parsed.success) {
    const state = get("state"),
      duration = get("duration");
    const items = [
      ...cards
        .filter((c) => {
          const f = c.fact;
          const seconds =
            f?.kind === "video" ? f.seconds : (f?.minutes ?? 0) * 60;
          return (
            (!state ||
              (state === "new"
                ? c.fresh
                : f?.kind === "video" &&
                  f.position > 0 &&
                  f.position < (f.seconds ?? Infinity))) &&
            (!duration ||
              (seconds &&
                (duration === "short" ? seconds <= 300 : seconds > 300)))
          );
        })
        .map((card) => ({
          topic: card.fact?.topic ?? "Без темы",
          type: card.fact?.kind ?? "text",
          title: card.title,
          course: card.courses[0]?.title ?? "",
          html: () => {
            const body = materialCard(card);
            return card.route
              ? body
              : `<div class="expired">${body}<p class="fine">${receipt(card)}</p>${card.repeat ? `<a class="btn sm btn-sec" href="${h(card.repeat)}">Получить снова в боте</a>` : ""}</div>`;
          },
        })),
      ...(state || duration ? [] : files).map((f) => ({
        topic: "Без темы",
        type: "file",
        title: f.title,
        course: "",
        html: () => fileCard(f),
      })),
    ];
    if (
      demo &&
      (!state || (state === "started" && get("demoStarted") === "1")) &&
      duration !== "long"
    )
      items.unshift({
        topic: "Звук",
        type: "video",
        title: "Как меняется высота звука",
        course: "",
        html: () => demo,
      });
    if (
      order === "topic" ||
      order === "type" ||
      order === "title" ||
      order === "course"
    )
      items.sort((a, b) => a[order].localeCompare(b[order], "ru"));
    const groups = new Map<string, string[]>();
    for (const item of items) {
      const group =
        order === "topic"
          ? item.topic
          : order === "type"
            ? (types.find(([key]) => key === item.type)?.[1] ?? "Другие")
            : order === "course"
              ? item.course || "Вне курсов"
              : "";
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(item.html());
    }
    const grid = Array.from(
      groups,
      ([label, entries]) =>
        `${label ? `<h2 class="h2">${h(label)}</h2>` : ""}<div class="kc-grid">${entries.join("")}</div>`,
    ).join("");
    const results = `<div id="materials" data-count="${materialsCount(items.length)}">${grid}${items.length ? "" : '<p class="empty">Ничего не нашлось. Измени запрос или сбрось фильтры.</p>'}</div>`;
    if (get("fragment") === "results") return results;
    const sets = collections.length
      ? `<section ${filter === "saved" ? "hidden" : ""} class="kf-sets" id="collections"><h2 class="h2">Подборки</h2><div>${collections.map((g) => `<div class="kc-item" data-set="${g.id}">${collectionCard(g, true)}<button type="button" class="kc-save" data-save-set aria-label="Сохранить подборку" aria-pressed="false">${icon("mark", 17)}</button></div>`).join("")}</div></section>`
      : "";
    return cabinetPage({
      title,
      cabinet,
      section: "knowledge",
      menu: knowledgeMenu(cabinet, filter === "saved" ? "saved" : "all"),
      body: `<div class="page kp">${hero(title, cabinet, "navigation")}${pins}${sets}<div class="kf-caption${filter === "saved" ? " saved-caption" : ""}"><h2 class="h2 kf-heading">${filter === "saved" ? "Материалы" : "Все материалы"}</h2><div class="kf-applied" hidden></div></div><div class="kf-layout">${libraryTools(params, topics, courses, types)}${results}</div></div>`,
      scripts: ["/knowledge.js"],
    });
  }
  return cabinetPage({
    title,
    cabinet,
    section: "knowledge",
    menu: knowledgeMenu(cabinet, filter === "saved" ? "saved" : "all"),
    body: `<div class="page${readerPreview ? " kp" : ""}">${hero(title, cabinet)}<div class="kgrid one"><div class="k-pin">${pins}</div>${find}${parsed.success ? "" : errors}${shelf}${parsed.success ? list : ""}</div></div>`,
    sheets: sheet + topicSheet,
    scripts: ["/knowledge.js"],
  });
}
// Other publications on the same topic, below a material.
export function relatedRows(
  cards: KnowledgeCard[],
  id: string,
  topic: string | null,
) {
  const same = cards
    .filter((c) => c.id !== id && c.route && c.fact?.topic === topic && topic)
    .sort((a, b) =>
      (b.fact?.publishedAt ?? "").localeCompare(a.fact?.publishedAt ?? ""),
    );
  const related = [
    ...same.filter((c) => !c.courses.length).slice(0, 2),
    ...same.filter((c) => c.courses.length).slice(0, 1),
  ];
  return related.length
    ? `<div class="sechead"><h2 class="h2">Похожие материалы</h2></div><div class="rows">${related
        .map((c) => {
          const video = c.fact?.kind === "video";
          return row({
            title: h(c.title),
            sub: c.courses[0]
              ? `Из курса «${h(c.courses[0].title)}»`
              : kindLabel(c.fact),
            route: c.route ?? "",
            lead: `<span class="ic ${video ? "ic-ink" : "ic-mut"}">${icon(video ? "video" : "doc", video ? 20 : 18)}</span>`,
          });
        })
        .join("")}</div>`
    : "";
}
