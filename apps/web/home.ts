import { currentCourse } from "./home-prototype.js";
import { readerPreview } from "./reader-preview.js";
import { inspection } from "./reader-view.js";
import { welcomeSeen } from "./onboarding.js";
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
  homeRole,
  isMember,
  pagePolicy,
  readCabinet,
} from "./cabinet-shell.js";
import { courseInProgress } from "./course-cards.js";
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
export async function serveHome(req: IncomingMessage, res: ServerResponse) {
  const cookie = req.headers.cookie;
  const tab = new URL(req.url ?? "/", "http://localhost").searchParams.get(
    "tab",
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", pagePolicy);
  const cabinet = await readCabinet(cookie);
  if (readerPreview && req.headers["x-home-role"] === "1") {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end(homeRole(cabinet));
    return;
  }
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
  const course = readerPreview
    ? currentCourse(cabinet.courses)
    : ((member ? cabinet.courses.find(courseInProgress) : undefined) ??
      cabinet.courses[0]);
  const [
    authorClub,
    programme,
    news,
    lives,
    knowledge,
    files,
    guides,
    community,
    orders,
  ] = await Promise.all([
    readerPreview && cabinet.author && !member && !inspection()
      ? part(api("community/club", cookie).then((v) => communityView.parse(v)))
      : null,
    course
      ? part(
          api("courses/" + course.id, cookie).then((v) =>
            learnerProgrammeReply.parse(v),
          ),
        )
      : null,
    part(readNews(cookie)),
    part(readLives(cookie)),
    part(api("courses/knowledge", cookie).then((v) => knowledgeView.parse(v))),
    readerPreview
      ? part(
          api("courses/library", cookie).then(
            (v) => libraryReply.parse(v).botFiles,
          ),
        )
      : part(
          api("courses/knowledge?filter=recent", cookie).then((v) =>
            recentKnowledgeView
              .parse(v)
              .cards.flatMap((c) => ("file" in c ? [c] : [])),
          ),
        ),
    member ? part(readGuides(cookie)) : null,
    inspection()
      ? { linked: true, rows: [], introduction: null }
      : part(
          api(member ? "community/club" : "community/mine", cookie).then((v) =>
            communityView.parse(v),
          ),
        ),
    inspection() ? null : part(readOrders(cookie)),
  ]);
  const hidden = hiddenNews(cookie);
  res.end(
    homePage({
      cabinet,
      programme,
      news: news?.filter((n) => !hidden.has(n.id)).slice(0, 3) ?? null,
      lives,
      cards: knowledge?.cards ?? null,
      files,
      guides: guides ?? [],
      authorClub,
      community,
      seen: welcomeSeen(cookie, "club"),
      payment: inspection() ? "" : paymentStrip(orders),
    }),
  );
}
