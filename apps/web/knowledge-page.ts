import {
  libraryTools,
  matchesMaterialType,
  materialTypes,
  stateOptions,
} from "./library-tools.js";
import { fallbackCover } from "./catalogue-cover.js";
import { collectionArt } from "../../packages/contracts/club-guides.js";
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
  inGeneralFeed,
  previewTile,
  kindLabel,
  materialCard,
  materialsCount,
  row,
} from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { nextSession, shortTime } from "./live-page.js";

export interface BotFile {
  title: string;
  content: string;
  id?: string | undefined;
  source?: string | null | undefined;
}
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
function collectionCard(guide: ReaderGuide) {
  return `<a class="colc" href="/club/collections/${guide.id}"><span class="deck" aria-hidden="true"><span class="colcov">${collectionCover(guide)}</span></span><span class="colb"><span class="colt">${h(guide.title)}</span></span></a>`;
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
  return `<a class="kc" ${file.id ? `id="file-${h(file.id)}"` : ""} download="${h(file.title)}.txt" href="data:text/plain;charset=utf-8;base64,${Buffer.from(file.content).toString("base64")}">${previewTile(h(file.title), "Файл · TXT", fallbackCover(file.title, file.id ?? file.title, "file"), "download")}</a>`;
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
export function knowledgePage(data: KnowledgeData) {
  const { cabinet, guides } = data;
  const params = new URLSearchParams(data.params);
  if (!stateOptions.some(([id]) => id === params.get("state")))
    params.delete("state");
  const collections = guides.filter((g) => g.kind === "collection");
  const parsed = knowledgeView.safeParse(data.view);
  const get = (key: string) => params.get(key) ?? "";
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
  const cards = all
    .filter(
      (c) =>
        (inGeneralFeed(c) ||
          ["received", "saved", "mine", "recent"].includes(filter)) &&
        (filter !== "live" || c.live) &&
        (!topic || c.fact?.topic === topic) &&
        matchesMaterialType(c.id, c.fact, type) &&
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
    !["mine", "received"].includes(filter) ||
    topic ||
    course ||
    access === "open" ||
    (type && type !== "file")
      ? []
      : data.files;
  const types = materialTypes;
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

  const errors =
    '<div class="errcard" role="alert"><div class="bt">Не удалось загрузить материалы</div><a class="btn btn-pri" href="">Повторить</a></div>';
  const title = filter === "saved" ? "Закладки" : "Знания";
  if (!parsed.success)
    return cabinetPage({
      title,
      cabinet,
      section: "knowledge",
      menu: knowledgeMenu(cabinet, filter === "saved" ? "saved" : "all"),
      body: `<div class="page kp">${hero(title, cabinet, "navigation")}${errors}</div>`,
    });
  const state = get("state");
  const items = [
    ...cards
      .filter((c) => {
        if (!state) return true;
        if (state === "new") return c.fresh;
        const f = c.fact;
        return (
          f?.kind === "video" &&
          f.position > 0 &&
          f.position < (f.seconds ?? Infinity)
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
    ...(state ? [] : files).map((f) => ({
      topic: "Без темы",
      type: "file",
      title: f.title,
      course: "",
      html: () => fileCard(f),
    })),
  ];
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
    ? `<section ${filter === "saved" ? "hidden" : ""} class="kf-sets" id="collections"><h2 class="h2">Подборки</h2><div>${collections.map((g) => `<div class="kc-item" data-set="${g.id}">${collectionCard(g)}<button type="button" class="kc-save" data-save-set aria-label="Сохранить подборку" aria-pressed="false">${icon("mark", 17)}</button></div>`).join("")}</div></section>`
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
// Other publications on the same topic, below a material.
export function relatedRows(
  cards: KnowledgeCard[],
  id: string,
  topic: string | null,
) {
  const same = cards
    .filter(
      (c) =>
        inGeneralFeed(c) &&
        c.id !== id &&
        c.route &&
        c.fact?.topic === topic &&
        topic,
    )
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
