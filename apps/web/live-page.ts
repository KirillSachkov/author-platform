import { readerPreview } from "./reader-preview.js";
import { liveFeed, type LiveItem } from "../../packages/contracts/live.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  hero,
  backBar,
  cabinetPage,
  clock,
  knowledgeMenu,
  isMember,
  sectionHead,
} from "./cabinet-shell.js";
import { icon } from "./graphics.js";
import {
  materialCard,
  asterisk,
  courseMenu,
  coursePanel,
  courseRoute,
  row,
  lead,
} from "./course-cards.js";
import { escapeHtml as h } from "./html.js";
import type {
  KnowledgeCard,
  LearnerProgramme,
} from "../../packages/contracts/learning.js";

export const liveRoute = "/courses/live";
const zone = { timeZone: "Europe/Moscow" } as const;
export const format = (at: string) =>
  new Intl.DateTimeFormat("ru", {
    ...zone,
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(at)) + " МСК";
export function date(at: string) {
  return `<time datetime="${h(at)}">${h(format(at))}</time>`;
}
function piece(at: string, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat("ru", { ...zone, ...options })
    .format(new Date(at))
    .replace(/\.$/, "");
}
export function shortTime(at: string) {
  return `${piece(at, { weekday: "short" })} ${piece(at, { day: "numeric", month: "long" })}, ${piece(at, { hour: "2-digit", minute: "2-digit" })}`;
}
export function dateTile(event: LiveItem, attributes = "") {
  const tag = attributes ? "a" : "span";
  return `<${tag} class="ldate${event.courseId ? " course" : ""}" ${attributes}><b>${piece(event.at, { day: "numeric" })}</b><span class="mono">${piece(event.at, { month: "short" }).slice(0, 3)}</span></${tag}>`;
}
export function reminder(event: LiveItem) {
  if (event.started || Date.parse(event.at) <= Date.now()) return "";
  return `<button type="button" class="bellb${event.remind ? " on" : ""}" data-reminder="${event.id}" aria-pressed="${event.remind}">${icon("bell", 17)}<span data-label>${event.remind ? "Напомню" : "Напомнить"}</span></button>`;
}
export function liveRow(event: LiveItem, source = "") {
  const route = liveRoute + "/" + event.id + source;
  return `<div class="lrow">${dateTile(event, `href="${route}" aria-label="Открыть эфир"`)}<span class="rt"><a class="rtitle" href="${route}">${h(event.title)}</a><span class="rsub"><time datetime="${h(event.at)}">${shortTime(event.at)}</time></span></span>${reminder(event)}</div>`;
}
export function nextSession(items: LiveItem[], now = Date.now()) {
  return items.find((e) => !e.started && Date.parse(e.at) >= now);
}
export async function readLives(cookie: string) {
  const r = await fetch(new URL("/api/v1" + liveRoute, process.env.API_URL), {
    headers: { cookie },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error("Schedule unavailable");
  return liveFeed.parse(await r.json()).items;
}
export const recordingId = (event: LiveItem) => event.materials[0];
export const upcoming = (event: LiveItem) => !recordingId(event);
export function recordingRoute(id: string, from = "") {
  return (
    "/lessons/" +
    id +
    (from ? "?" + new URLSearchParams({ from }).toString() : "")
  );
}
export function recordingRow(
  event: LiveItem,
  materials: Map<string, KnowledgeCard>,
  from = "",
) {
  const recording = recordingId(event);
  if (!recording) return "";
  const card = materials.get(recording);
  const seconds = card?.fact?.seconds;
  return `<a class="row" href="${h(recordingRoute(recording, from))}">${lead("video", "ic-ink")}<span class="rt"><span class="rtitle">${h(card?.title ?? event.title)}${card?.fresh ? asterisk("новое") : ""}</span><span class="rsub">Запись эфира · ${piece(event.at, { day: "numeric", month: "long" })}${seconds ? " · " + clock(seconds) : ""}</span></span>${icon("chevron", 18)}</a>`;
}
// Newest recordings lead.
const recordings = (items: LiveItem[]) =>
  items.filter((e) => !upcoming(e)).sort((a, b) => b.at.localeCompare(a.at));
// The programme's own schedule tab.
export function courseLives(
  items: LiveItem[],
  course: string,
  materials: Map<string, KnowledgeCard>,
) {
  const own = items.filter((e) => e.courseId === course);
  const soon = own.filter(upcoming);
  const recorded = recordings(own);
  return {
    count: own.length,
    body:
      (soon.length
        ? `${sectionHead("Ближайшие")}<div class="rows">${soon.map((e) => liveRow(e, "?from=course")).join("")}</div>`
        : "") +
      (recorded.length
        ? `${sectionHead("Записи")}<div class="rows">${recorded.map((e) => recordingRow(e, materials, courseRoute(course) + "&tab=lives")).join("")}</div>`
        : "") +
      (own.length
        ? ""
        : '<div class="emptycard" style="margin-top: 16px"><div class="bt">Эфиров по курсу пока нет</div></div>') +
      `<a class="link" style="margin-top: 6px" href="${liveRoute}">Все эфиры${icon("arrowsmall", 16)}</a>`,
  };
}
function card(event: LiveItem, detail: boolean, source: string) {
  const route = liveRoute + "/" + event.id + source;
  const chat = event.courseId
    ? `/courses/${event.courseId}?published=1#community`
    : "/club#community";
  const join =
    detail && !event.materials.length
      ? `<a class="bellb" href="${h(event.link)}" rel="noreferrer">${icon("radio", 17)}Перейти на встречу</a>`
      : "";
  return `<div class="livec">${dateTile(event)}<span class="rt">${detail ? (readerPreview ? "" : `<span class="rtitle">${h(event.title)}</span>`) : `<a class="rtitle" href="${route}">${h(event.title)}</a>`}<span class="rsub"><time datetime="${h(event.at)}">${shortTime(event.at)}</time>${event.started && !event.materials.length ? " · эфир начался" : ""}</span></span><span class="la">${join}<a class="bellb" href="${chat}">${icon("chat", 17)}Вопрос</a>${reminder(event)}</span></div>`;
}
export function livePage(
  items: LiveItem[],
  cabinet: Cabinet,
  materials: Map<string, KnowledgeCard>,
  detail = false,
  fromKnowledge = false,
  context?: {
    programme: LearnerProgramme;
    count: number | null;
    guide: boolean;
  },
) {
  const source = context
    ? "?from=course"
    : fromKnowledge
      ? "?from=knowledge"
      : "";
  const [event] = items;
  const lab = !!readerPreview && !detail && !context;
  const now = Date.now();
  const soon = items.filter(
    (e) => upcoming(e) && (!lab || Date.parse(e.at) >= now),
  );
  const past = lab
    ? items.filter((e) => upcoming(e) && Date.parse(e.at) < now).reverse()
    : [];
  const started = past.length
    ? sectionHead("Уже начались · без записи") +
      past.map((e) => card(e, false, source)).join("")
    : "";
  const recorded = recordings(items);
  const list =
    lab && recorded.length
      ? `<div class="kc-grid">${recorded
          .map((e) => {
            const id = recordingId(e)!;
            const item = materials.get(id);
            return item && item.route
              ? materialCard(
                  { ...item, live: true },
                  recordingRoute(id, liveRoute + source),
                )
              : recordingRow(e, materials, liveRoute + source);
          })
          .join("")}</div>`
      : recorded.length
        ? `<div class="rows">${recorded.map((e) => recordingRow(e, materials, liveRoute + source)).join("")}</div>`
        : `<p class="empty">${isMember(cabinet) || cabinet.author ? "Записей пока нет" : "Записи эфиров клуба доступны участникам клуба."}</p>`;
  const body =
    detail && event
      ? `<h1 class="h1">${h(event.title)}</h1>${card(event, true, source)}${event.materials.length ? sectionHead("Запись и материалы") + `<div class="rows">${event.materials.map((id, i) => row({ title: i ? h(materials.get(id)?.title ?? "Материал") : "Смотреть запись", route: recordingRoute(id, liveRoute + "/" + event.id + source), lead: lead(i ? "doc" : "video", i ? "ic-mut" : "ic-ink") })).join("")}</div>` : ""}`
      : `${lab ? hero("Эфиры", cabinet, "navigation") : '<h1 class="h1">Эфиры</h1>'}${
          lab && soon.length
            ? `<section class="kf-next">${sectionHead("Ближайший эфир")}${card(soon[0]!, false, source)}</section>${
                soon.length > 1
                  ? sectionHead("Расписание") +
                    soon
                      .slice(1)
                      .map((e) => card(e, false, source))
                      .join("")
                  : ""
              }`
            : sectionHead("Ближайшие") +
              (soon.length
                ? soon.map((e) => card(e, false, source)).join("")
                : '<div class="emptycard"><div class="bt">Эфиров пока не запланировано</div></div>')
        }${started}${sectionHead("Записи", recorded.length ? { label: "В Знаниях", route: "/courses/library?filter=live" } : undefined)}${list}`;
  return cabinetPage({
    title: detail && event ? event.title : "Эфиры",
    cabinet,
    section: context ? "courses" : "knowledge",
    bars: context
      ? backBar("Эфиры курса", courseRoute(context.programme.id) + "&tab=lives")
      : detail
        ? backBar("Эфиры", liveRoute + source)
        : lab
          ? ""
          : backBar("Знания", "/courses/library"),
    ...(context ? { panelCourse: coursePanel(context.programme) } : {}),
    menu: context
      ? courseMenu(context.programme, {
          active: "lives",
          lives: context.count,
          guide: context.guide,
        })
      : knowledgeMenu(cabinet, "lives"),
    body: `<div class="page ${lab ? "kp" : "narrow cpage"}">${body}</div>`,
    scripts: lab ? ["/live.js", "/knowledge.js"] : ["/live.js"],
  });
}
