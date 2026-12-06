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
export const collectionCovers = ["mics", "start", "mont"] as const;
export function collectionCover(index: number) {
  return artwork("colcov-" + collectionCovers[index % collectionCovers.length]);
}
export function collectionSize(guide: ReaderGuide) {
  return guide.sections.reduce((n, s) => n + s.steps.length, 0);
}
export function collectionMenu(collections: ReaderGuide[], active?: string) {
  return collections.map((g, i) => ({
    ...(i ? {} : { head: "Подборки" }),
    label: g.title,
    icon: "star",
    route: "/club/collections/" + g.id,
    count: collectionSize(g),
    on: g.id === active,
  }));
}
function collectionCard(guide: ReaderGuide, index: number) {
  return `<a class="colc" href="/club/collections/${guide.id}"><span class="colcov" aria-hidden="true">${collectionCover(index)}</span><span class="colb"><span class="colt">${h(guide.title)}</span><span class="cols">${materialsCount(collectionSize(guide))}</span></span></a>`;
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
  return `<div class="fcard"${file.id ? ` id="file-${h(file.id)}"` : ""}><span class="fth">${icon("template", 22)}<span class="fext">${extension}</span></span><span class="fbody"><span class="mtitle">${h(file.title)}</span><span class="mmeta"><span>Шаблон</span></span><span class="mmeta"><span class="src">${file.source ? "Получен в боте · " + h(file.source) : "Получен в боте"}</span></span></span><a class="dl" download="${h(file.title)}.txt" aria-label="Скачать файл «${h(file.title)}»" href="data:text/plain;charset=utf-8;base64,${Buffer.from(file.content).toString("base64")}">${icon("download")}</a></div>`;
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
  const { cabinet, params, guides } = data;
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
  const count = cards.length + files.length;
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
  if (filter === "saved") active.push(["Сохранённые", "filter"]);
  if (filter === "received") active.push(["Полученные", "filter"]);
  if (filter === "live") active.push(["Записи эфиров", "filter"]);
  const marked = [type, access, course].filter(Boolean).length;
  const collections = guides.filter((g) => g.kind === "collection");
  const plain =
    parsed.success && !q && !topic && !marked && !filter && collections.length;
  const pins =
    (member && cabinet.navigator
      ? `<a class="npin" href="/club/navigation?from=knowledge" style="margin: 2px 0 12px"><span class="npi">${icon("compass")}</span><span class="rt"><span class="npt">Навигация</span></span>${icon("chevron", 18)}</a>`
      : "") +
    (() => {
      const next = nextSession(data.lives);
      return next && !course
        ? `<a class="lstrip" href="/courses/live?from=knowledge" style="margin: -2px 0 12px"><span class="ic ic-gold">${icon("radio")}</span><span class="rt"><span class="rtitle">Эфиры</span><span class="rsub">${shortTime(next.at)}</span></span>${icon("chevron", 18)}</a>`
        : "";
    })();
  const side = !isPublic(cabinet) && Boolean(pins || plain);
  const chip = (
    key: string,
    value: string,
    current: string,
    label: string,
    cls: string,
  ) =>
    `<a class="${cls}${current === value ? " on" : ""}" data-choice="${h(key + ":" + value)}" href="${route(params, { [key]: value })}"${current === value ? ' aria-current="true"' : ""}>${h(label)}</a>`;
  // The same choices as in the filters of a phone, with what they would show.
  const group = (
    head: string,
    key: string,
    current: string,
    symbol: string,
    values: [string, string, number][],
  ) =>
    values.length > 1
      ? values.map(([value, label, n], i) => ({
          ...(i ? {} : { head }),
          desktopOnly: true,
          label,
          icon: key === "type" && value ? value : symbol,
          route: address(params, { [key]: value }),
          on: current === value && Boolean(value),
          count: n || "",
        }))
      : [];
  const hidden = filters
    .filter((key) => key !== "q" && get(key))
    .map((key) => `<input type="hidden" name="${key}" value="${h(get(key))}">`)
    .join("");
  const shown = Math.max(1, Number(params.get("pages")) || 1) * pageSize;
  const feed = cards
    .slice(0, Math.max(0, shown - files.length))
    .map((card) => {
      const body = materialCard(card);
      // A lesson shared by several programmes keeps a way into each of them.
      if (card.route && card.courses.length > 1)
        return `<div class="expired">${body}<p class="fine">${card.courses.map((c) => `<a href="/courses/${c.id}/lessons/${card.id}">Курс «${h(c.title)}»</a>`).join(" · ")}</p></div>`;
      if (card.route) return body;
      return `<div class="expired">${body}<p class="fine">${receipt(card)}</p>${card.repeat ? `<a class="btn sm btn-sec" href="${h(card.repeat)}">Получить снова в боте</a>` : ""}</div>`;
    })
    .join("");
  const find = `<div class="k-find"><form class="srow" action="/courses/library" role="search"><div class="searchw">${icon("search")}<input class="search" type="search" name="q" value="${h(q)}" placeholder="${scope ? "Найти в курсе" : "Найти в знаниях"}" aria-label="Поиск по знаниям"></div>${hidden}<button type="button" class="fbtn" aria-label="Фильтры" data-open-sheet="filters">${icon("filter")}${marked ? `<span class="nbadge">${marked}</span>` : ""}</button></form>${scope ? `<div class="scoperow"><span class="scope">Курс «${h(scope[1])}»<a class="scx" aria-label="Искать во всех материалах" href="${route(params, { course: "" })}">${icon("cross", 14)}</a></span></div>` : ""}${topics.length ? `<div class="ctrl">${chip("topic", "", topic, "Все темы", "pillb")}${topics.map((t) => chip("topic", t, topic, t, "pillb")).join("")}</div>` : ""}${active.length ? `<div class="active">${active.map(([label, key]) => `<a class="fchip" href="${route(params, { [key]: "" })}">${h(label)}${icon("cross", 18)}</a>`).join("")}</div>` : ""}</div>`;
  const errors =
    '<div class="errcard" role="alert"><div class="bt">Не удалось загрузить материалы</div><a class="btn btn-pri" href="">Повторить</a></div>';
  const shelf = plain
    ? `<div class="k-cols"><div class="sechead"><h2 class="h2">Подборки</h2><span class="mono mutc">${collections.length}</span></div><div class="cshelf">${collections.map(collectionCard).join("")}</div></div>`
    : "";
  const list = `<div class="k-feed" id="materials"><div class="count"><span class="mono">${materialsCount(count)}</span><a class="mono sortb" href="${route(params, { order: order === "course" ? "" : "course" })}">${order === "course" ? "По курсам" : "Сначала новые"}${icon("sort", 14)}</a></div><div class="feed">${files.map(fileCard).join("")}${feed}</div>${count > shown ? `<a class="btn btn-line" style="margin-top: 18px" href="${route(params, { pages: String(Math.floor(shown / pageSize) + 1) })}">Показать ещё</a>` : ""}${count ? "" : `<p class="empty">${q || topic || marked ? "Ничего не нашлось" : "Здесь пока нет материалов"}</p>`}</div>`;
  const sheet = `<button type="button" class="scrim" data-scrim="filters" data-close-sheet aria-label="Закрыть фильтры" hidden></button><div class="sheet" id="filters" role="dialog" aria-modal="true" aria-label="Фильтры материалов" hidden data-filters><div class="grab"></div><div class="shd"><span class="h2">Фильтры</span><a class="link" style="padding: 0 10px" href="/courses/library">Сбросить</a></div><div class="shbody"><div class="fs"><div class="fl">Тип</div><div class="fchips">${types.map(([key, label]) => chip("type", key, type, label, "fcb")).join("")}</div></div>${courses.length ? `<div class="fs"><div class="fl">Курс</div><div class="fchips">${chip("course", "", course, "Все", "fcb")}${courses.map(([id, title]) => chip("course", id, course, title, "fcb")).join("")}</div></div>` : ""}<div class="fs"><div class="fl">Доступ</div><div class="seg">${chip("access", "", access, "Все", "segb")}${chip("access", "mine", access, "Доступные мне", "segb")}${chip("access", "open", access, "Бесплатные", "segb")}</div></div><div class="fs"><div class="fl">Мои материалы</div><div class="seg">${chip("filter", "", filter, "Все", "segb")}${chip("filter", "received", filter, "Полученные", "segb")}${chip("filter", "saved", filter, "Сохранённые", "segb")}</div></div></div><div class="foot"><button type="button" class="btn btn-pri" data-choice="show" data-close-sheet>Показать ${materialsCount(count)}</button></div></div>`;
  return cabinetPage({
    title: "Знания",
    cabinet,
    section: "knowledge",
    menu: [
      ...knowledgeMenu(cabinet, filter === "saved" ? "saved" : "all"),
      ...group("Темы", "topic", topic, "filter", [
        ["", "Все темы", 0],
        ...topics.map((t): [string, string, number] => [
          t,
          t,
          all.filter((c) => c.fact?.topic === t).length,
        ]),
      ]),
      ...group(
        "Формат",
        "type",
        type,
        "files",
        types.map(([key, label]): [string, string, number] => [
          key,
          key ? label : "Любой",
          key ? all.filter((c) => c.fact?.kind === key).length : 0,
        ]),
      ),
      ...group("Курсы", "course", course, "book", [
        ["", "Все курсы", 0],
        ...courses.map(([key, label]): [string, string, number] => [
          key,
          label,
          all.filter((c) => c.courses.some((item) => item.id === key)).length,
        ]),
      ]),
      ...collectionMenu(collections),
    ],
    body: `<div class="page">${hero("Знания", cabinet)}<div class="kgrid ${side ? "two" : "one"}"><div class="k-pin">${pins}</div>${find}${parsed.success ? "" : errors}${shelf}${parsed.success ? list : ""}</div></div>`,
    sheets: sheet,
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
