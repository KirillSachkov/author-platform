import { guideWorkspace } from "../../packages/contracts/club-guides.js";
import {
  knowledgeView,
  type KnowledgeCard,
} from "../../packages/contracts/learning.js";
import {
  draftsCount,
  publicationState,
  readProgrammes,
  type Programme,
} from "./admin-page.js";
import { adminDate, adminHead, adminShell, emptyRow } from "./admin-shell.js";
import { placements } from "../../packages/contracts/programmes.js";
import { authorCourse, authorNews } from "./author-routes.js";
import { lessonsCount } from "./course-cards.js";
import { artwork, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { readOffers } from "./admin-sales-page.js";

export interface ContentMatch {
  title: string;
  route: string;
  fragments: {
    blockId: string;
    before: string | null;
    text: string;
    after: string | null;
  }[];
}
const shown = 10;

async function readKnowledge(cookie: string) {
  const reply = await fetch(
    new URL("/api/v1/courses/knowledge", process.env.API_URL),
    { headers: { cookie }, signal: AbortSignal.timeout(5000) },
  );
  if (!reply.ok) throw new Error("Knowledge unavailable");
  return knowledgeView.parse(await reply.json()).cards;
}
async function readGuides(cookie: string) {
  const reply = await fetch(
    new URL("/api/v1/courses/club/guides", process.env.API_URL),
    {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "list" }),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!reply.ok) throw new Error("Guides unavailable");
  return guideWorkspace.parse(await reply.json());
}

const cols = "--cols: 2.2fr 1fr 1fr 1fr auto";
const badges = {
  new: '<span class="badge draft">Черновик</span>',
  drafts: '<span class="badge draft">Есть черновики</span>',
  changes: '<span class="badge draft">Есть изменения</span>',
  published: '<span class="badge ok">Опубликован</span>',
};
function courseRow(course: Programme, access: string) {
  const drafts = course.drafts.length;
  const lessons = lessonsCount(course.lessons);
  const badge = badges[publicationState(course)];
  return `<a class="tr" style="${cols}" href="/author/courses/${course.id}"><span class="tcell"><span class="thumb">${artwork("work-cover-" + course.cover)}</span><span class="rt"><span class="rtt">${h(course.title)}</span><span class="rts only-m">${h([access, lessons].filter(Boolean).join(" · "))}</span></span></span><span class="c2 hide-m">${h(access)}</span><span class="c3 hide-m">${lessons}</span><span class="c4 hide-m">${drafts ? draftsCount(drafts) : "нет"}</span>${badge}</a>`;
}
function materialAccess(card: KnowledgeCard | undefined, club: boolean) {
  if (card?.open) return "Всем";
  if (club) return "Клуб";
  return card?.courses.length ? "По покупке" : "";
}
function materialRow(
  match: ContentMatch,
  card: KnowledgeCard | undefined,
  club: boolean,
  known: boolean,
  courses: Programme[],
) {
  const id = match.route.split("/").at(-1) ?? "";
  const course = courses.length === 1 ? courses[0] : undefined;
  const route = course
    ? `${authorCourse(course.id)}/lessons/${id}`
    : match.route;
  const courseNames = courses.map((p) => p.title).join(" · ");
  const kind = card?.fact?.kind ?? "text";
  const symbol = { video: "video", text: "text", file: "clip" }[kind];
  const topic = card?.fact?.topic ?? "";
  const published = card?.fact?.publishedAt
    ? adminDate(card.fact.publishedAt)
    : card
      ? ""
      : known
        ? "Черновик"
        : "";
  const fragments = match.fragments
    .map(
      (f) =>
        `<a class="rts adm-hit" href="${h(route)}#${f.blockId}">${[
          f.before,
          f.text,
          f.after,
        ]
          .filter(Boolean)
          .map((s) => h(s ?? ""))
          .join(" · ")}</a>`,
    )
    .join("");
  return `<div class="tr" style="${cols}"><span class="tcell"><span class="pl" style="width: 34px; height: 34px">${workIcon(symbol, 17)}</span><span class="rt"><a class="rtt" href="${h(route)}">${h(match.title)}</a>${courseNames ? `<span class="rts">${h(courseNames)}</span>` : ""}<span class="rts only-m">${h([topic, published].filter(Boolean).join(" · "))}</span>${fragments}</span></span><span class="c2 hide-m">${h(topic)}</span><span class="c3 hide-m">${materialAccess(card, club)}</span><span class="c4 hide-m">${published}</span><a class="ib" style="width: 32px" href="${h(route)}" aria-label="Открыть ${h(match.title)}">${workIcon("more", 18)}</a></div>`;
}

export async function contentPage(
  cookie: string,
  params: URLSearchParams,
  matches: ContentMatch[],
) {
  const query = params.get("q") ?? "";
  const optional = <T>(value: Promise<T>) => value.catch(() => null);
  const [programmes, offers, guides, knowledge] = await Promise.all([
    optional(readProgrammes(cookie)),
    optional(readOffers(cookie)),
    optional(readGuides(cookie)),
    optional(readKnowledge(cookie)),
  ]);
  const cards = new Map(knowledge?.map((c) => [c.id, c]));
  const materialId = (m: ContentMatch) => m.route.split("/").at(-1) ?? "";
  const card = (m: ContentMatch) => cards.get(materialId(m));
  const coursesByMaterial = new Map<string, Programme[]>();
  for (const programme of programmes ?? [])
    for (const id of new Set(
      placements(programme.entries).map((entry) => entry.materialId),
    )) {
      const courses = coursesByMaterial.get(id) ?? [];
      courses.push(programme);
      coursesByMaterial.set(id, courses);
    }
  const inClub = new Set(
    guides?.selections.filter((s) => !s.archived).map((s) => s.id),
  );
  const onSale = new Set(
    offers?.offers.flatMap((o) =>
      o.parts.filter((p) => p.kind === "course").map((p) => p.id),
    ),
  );
  const access = (id: string) =>
    [onSale.has(id) ? "По покупке" : "", inClub.has(id) ? "Клуб" : ""]
      .filter(Boolean)
      .join(" · ");
  const time = (m: ContentMatch) =>
    Date.parse(card(m)?.fact?.publishedAt ?? "") || Infinity;
  const sorted = [...matches].sort((a, b) => (time(a) < time(b) ? 1 : -1));
  const all = Boolean(query) || params.get("all") === "1";
  const rows = all ? sorted : sorted.slice(0, shown);
  const collections = guides?.guides.filter((g) => g.kind === "collection");
  const count = (n: number | undefined) => (n === undefined ? "" : ` · ${n}`);
  return adminShell({
    title: "Контент",
    active: "content",
    scripts: ["/materials.js", "/programmes.js"],
    body: `${adminHead("Контент", `<a class="btn sm acc" href="#create">${workIcon("plus", 16)}Создать</a>`)}
<div class="chips" style="margin-top: 14px"><a class="chip on" href="#courses" aria-current="true">Курсы${count(programmes?.length)}</a><a class="chip" href="#materials">Знания · ${matches.length}</a><a class="chip" href="/author/guides">Подборки${count(collections?.length)}</a><a class="chip" href="/author/guides">Навигация</a><a class="chip" href="${authorNews}">Объявления</a></div>
<p class="fine adm-note" role="status" aria-live="polite"></p>
<section class="adm-create" id="create" aria-label="Создать"><div class="g2"><form class="card adm-form" id="create-course"><h2 class="h2">Новый курс</h2><label class="field"><span class="flab">Название курса</span><input class="inp" name="title" required maxlength="200"></label><button class="btn acc">Создать программу</button></form><form class="card adm-form" data-create><h2 class="h2">Новый материал</h2><label class="field"><span class="flab">Название нового материала</span><input class="inp" type="text" required maxlength="200" name="title"></label><button class="btn acc">Создать черновик</button></form></div></section>
<div class="sh" id="courses"><h2 class="h2">Курсы</h2></div>
${
  programmes
    ? programmes.length
      ? `<div class="tbl"><div class="tr th" style="${cols}"><span>Курс</span><span>Доступ</span><span>Уроки</span><span>Черновики</span><span>Статус</span></div>${programmes.map((c) => courseRow(c, access(c.id))).join("")}</div>`
      : `<div class="rows">${emptyRow("Курсов пока нет.")}</div>`
    : `<div class="rows">${emptyRow("Не удалось загрузить программы.")}</div>`
}
<div class="sh" id="materials"><h2 class="h2">${query ? "Знания · найденное" : all ? "Знания" : "Знания · последние"}</h2><form class="inp ph" style="min-height: 40px; width: 220px; max-width: 50%" method="get" action="/author/materials#materials" role="search">${workIcon("search", 16)}<input class="adm-in" type="text" name="q" maxlength="200" value="${h(query)}" placeholder="Найти" aria-label="Поиск по материалам"></form></div>
${
  rows.length
    ? `<div class="tbl"><div class="tr th" style="${cols}"><span>Материал</span><span>Тема</span><span>Доступ</span><span>Опубликован</span><span></span></div>${rows.map((m) => materialRow(m, card(m), inClub.has(materialId(m)), Boolean(knowledge), coursesByMaterial.get(materialId(m)) ?? [])).join("")}</div>`
    : `<div class="rows">${emptyRow("Материалов не найдено.")}</div>`
}${rows.length < sorted.length ? `<a class="btn sec" style="margin-top: 10px" href="/author/materials?all=1#materials">Показать все · ${sorted.length}</a>` : ""}${query ? `<a class="btn sec" style="margin-top: 10px" href="/author/materials#materials">Сбросить поиск</a>` : ""}`,
  });
}
