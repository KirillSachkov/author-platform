import type { IncomingMessage, ServerResponse } from "node:http";
import { communityView } from "../../packages/contracts/community.js";
import {
  knowledgeView,
  learnerProgrammeReply,
  libraryReply,
  recentKnowledgeView,
} from "../../packages/contracts/learning.js";
import { accountPage } from "./account-page.js";
import { hiddenNews, readNews } from "./announcements-page.js";
import {
  isMember,
  pagePolicy,
  progressOf,
  readCabinet,
} from "./cabinet-shell.js";
import { ownCourses } from "./course-cards.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { readGuides } from "./guides-page.js";
import { homePage, personalHomePage } from "./home-page.js";
import { paymentStrip, readOrders } from "./orders.js";
import { readLives } from "./live-page.js";

async function api(path: string, cookie: string): Promise<unknown> {
  const reply = await fetch(new URL("/api/v1/" + path, process.env.API_URL), {
    headers: { cookie },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  if (!reply.ok) throw new Error("Unavailable");
  return reply.json();
}
// The club comes first, then the groups of the courses the reader takes.
async function communities(cabinet: Cabinet, cookie: string) {
  const scopes = [
    ...(isMember(cabinet) ? ["club"] : []),
    ...ownCourses(cabinet.courses)
      .slice(0, 4)
      .map((c) => c.id),
  ];
  const views = await Promise.all(
    scopes.map((scope) =>
      api("community/" + scope, cookie)
        .then((v) => communityView.parse(v))
        .catch(() => null),
    ),
  );
  const found = views.filter((v) => v !== null);
  const [first] = found;
  return first
    ? {
        ...first,
        // A chat bundled with several purchases is listed once.
        rows: [
          ...new Map(
            found.flatMap((v) => v.rows).map((r) => [r.id, r]),
          ).values(),
        ],
        club: isMember(cabinet) ? (views[0]?.rows ?? []) : [],
      }
    : null;
}
export async function serveHome(req: IncomingMessage, res: ServerResponse) {
  const cookie = req.headers.cookie;
  const tab = new URL(req.url ?? "/", "http://localhost").searchParams.get(
    "tab",
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", pagePolicy);
  const cabinet = await readCabinet(cookie);
  if (!cabinet || !cookie) {
    res.end(accountPage());
    return;
  }
  // One unavailable part never hides the rest of the page.
  const part = <T>(value: Promise<T>) => value.catch(() => null);
  if (tab === "courses") {
    res.end(personalHomePage(cabinet, tab));
    return;
  }
  if (tab === "materials") {
    const [cards, files] = await Promise.all([
      part(
        api("courses/knowledge?filter=mine", cookie).then(
          (v) => knowledgeView.parse(v).cards,
        ),
      ),
      part(
        api("courses/library", cookie).then(
          (v) => libraryReply.parse(v).botFiles,
        ),
      ),
    ]);
    res.end(personalHomePage(cabinet, tab, { cards, files }));
    return;
  }
  const member = isMember(cabinet);
  const course =
    cabinet.courses.find((c) => progressOf(c).started) ?? cabinet.courses[0];
  const [programme, news, lives, knowledge, recent, guides, community] =
    await Promise.all([
      course
        ? part(
            api("courses/" + course.id, cookie).then((v) =>
              learnerProgrammeReply.parse(v),
            ),
          )
        : null,
      part(readNews(cookie)),
      part(readLives(cookie)),
      part(
        api("courses/knowledge", cookie).then((v) => knowledgeView.parse(v)),
      ),
      part(
        api("courses/knowledge?filter=recent", cookie).then((v) =>
          recentKnowledgeView.parse(v),
        ),
      ),
      member ? part(readGuides(cookie)) : null,
      part(communities(cabinet, cookie)),
    ]);
  const hidden = hiddenNews(cookie);
  res.end(
    homePage({
      cabinet,
      programme,
      news: news?.filter((n) => !hidden.has(n.id)).slice(0, 3) ?? null,
      lives,
      cards: knowledge?.cards ?? null,
      files: (recent?.cards ?? []).flatMap((c) => ("file" in c ? [c] : [])),
      guides: guides ?? [],
      community,
      payment: paymentStrip(await part(readOrders(cookie))),
    }),
  );
}
