import { liveFeed, type LiveItem } from "../../packages/contracts/live.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  cabinetPage,
  hero,
  isMember,
  knowledgeMenu,
  sectionHead,
} from "./cabinet-shell.js";
import { posterTile, recordedOf, recordingTile, tiles } from "./event-tile.js";
import { courseRoute } from "./course-cards.js";
import { escapeHtml as h } from "./html.js";
import { liveRoute, recordingId, upcoming, zone } from "./live-parts.js";
export {
  liveRoute,
  nextSession,
  recordingId,
  recordingRoute,
  upcoming,
} from "./live-parts.js";
import type { KnowledgeCard } from "../../packages/contracts/learning.js";

export const format = (at: string) =>
  new Intl.DateTimeFormat("ru", {
    ...zone,
    dateStyle: "long",
    timeStyle: "short",
  }).format(new Date(at)) + " МСК";
export function date(at: string) {
  return `<time datetime="${h(at)}">${h(format(at))}</time>`;
}
export async function readLives(cookie: string) {
  const r = await fetch(new URL("/api/v1" + liveRoute, process.env.API_URL), {
    headers: { cookie },
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error("Schedule unavailable");
  return liveFeed.parse(await r.json()).items;
}
// The programme's own schedule tab.
export function courseLives(
  items: LiveItem[],
  course: string,
  materials: Map<string, KnowledgeCard>,
) {
  const own = items.filter((e) => e.courseId === course);
  const soon = own.filter(upcoming);
  const published = new Set(own.map(recordingId).filter(Boolean));
  const recorded = recordedOf(own, materials).filter((r) =>
    published.has(r.id),
  );
  return {
    count: own.length,
    items: own,
    body: `${soon.length ? sectionHead("Ближайшие") + tiles(soon.map((e) => posterTile(e, "?from=course"))) : ""}${
      recorded.length
        ? sectionHead("Записи") +
          tiles(
            recorded.map((r) =>
              recordingTile(r, courseRoute(course) + "&tab=lives"),
            ),
          )
        : ""
    }${own.length ? "" : '<div class="emptycard"><div class="bt">Эфиров по курсу пока нет</div></div>'}`,
  };
}
export function livePage(
  items: LiveItem[],
  cabinet: Cabinet,
  materials: Map<string, KnowledgeCard>,
  fromKnowledge = false,
) {
  const source = fromKnowledge ? "?from=knowledge" : "";
  const now = Date.now();
  const ahead = items.filter(upcoming);
  const soon = ahead.filter((e) => Date.parse(e.at) >= now);
  const past = ahead.filter((e) => Date.parse(e.at) < now).reverse();
  const recorded = recordedOf(items, materials);
  const posters = (list: LiveItem[]) =>
    tiles(list.map((e) => posterTile(e, source)));
  const body = `${hero("Эфиры", cabinet, "navigation")}${
    soon.length
      ? sectionHead(soon.length > 1 ? "Ближайшие" : "Ближайший эфир") +
        posters(soon)
      : `${sectionHead("Ближайшие")}<div class="emptycard"><div class="bt">Эфиров пока не запланировано</div></div>`
  }${past.length ? sectionHead("Уже начались · без записи") + posters(past) : ""}${sectionHead("Записи")}${
    recorded.length
      ? tiles(recorded.map((r) => recordingTile(r, liveRoute + source)))
      : `<p class="empty">${isMember(cabinet) || cabinet.author ? "Записей пока нет" : "Записи эфиров клуба доступны участникам клуба."}</p>`
  }`;
  return cabinetPage({
    title: "Эфиры",
    cabinet,
    section: "knowledge",
    menu: knowledgeMenu(cabinet, "lives"),
    body: `<div class="page kp">${body}</div>`,
    scripts: ["/knowledge.js"],
  });
}
