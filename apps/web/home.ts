import { currentCourse } from "./home-blocks.js";
import { authorChatLink, welcomeSeen } from "./onboarding.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { communityView } from "../../packages/contracts/community.js";
import {
  knowledgeView,
  learnerProgrammeReply,
  libraryReply,
} from "../../packages/contracts/learning.js";
import { featuredTools } from "../../packages/contracts/showcase.js";
import { accountPage } from "./account-page.js";
import { openedNews, readNews } from "./announcements-page.js";
import {
  canPreviewClub,
  hasSite,
  homeRole,
  isMember,
  pagePolicy,
  readCabinet,
} from "./cabinet-shell.js";
import { homePage } from "./home-page.js";
import { homePurchases, readOrders } from "./orders.js";
import { readLives } from "./live-page.js";
import { readerPage } from "./reader-page.js";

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
  if (req.headers["x-home-role"] === "1") {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end(homeRole(cabinet));
    return;
  }
  if (!cabinet || !cookie) {
    res.end(accountPage());
    return;
  }
  // Old addresses of what stands in Courses and Knowledge now.
  const moved = {
    courses: "/courses",
    materials: "/courses/library?filter=mine",
  };
  if (hasSite(cabinet) && (tab === "courses" || tab === "materials")) {
    res.writeHead(302, { Location: moved[tab] }).end();
    return;
  }
  // One unavailable part never hides the rest of the page.
  const part = <T>(value: Promise<T>) => value.catch(() => null);
  if (!hasSite(cabinet)) {
    const [cards, files, community, orders] = await Promise.all([
      part(
        api("courses/knowledge?filter=received", cookie).then(
          (v) => knowledgeView.parse(v).cards,
        ),
      ),
      part(
        api("courses/library", cookie).then(
          (v) => libraryReply.parse(v).botFiles,
        ),
      ),
      part(api("community/mine", cookie).then((v) => communityView.parse(v))),
      part(readOrders(cookie)),
    ]);
    res.end(
      readerPage({
        cabinet,
        cards,
        files,
        community,
        ...homePurchases(orders),
      }),
    );
    return;
  }
  const member = isMember(cabinet);
  const course = currentCourse(cabinet.courses);
  const [
    authorClub,
    programme,
    news,
    lives,
    knowledge,
    community,
    orders,
    featured,
  ] = await Promise.all([
    canPreviewClub(cabinet)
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
    part(
      api(member ? "community/club" : "community/mine", cookie).then((v) =>
        communityView.parse(v),
      ),
    ),
    part(readOrders(cookie)),
    member || cabinet.author
      ? part(
          api("courses/club-library/featured", cookie).then((v) =>
            featuredTools.parse(v),
          ),
        )
      : null,
  ]);
  res.end(
    homePage({
      cabinet,
      host: req.headers.host,
      allLatest: tab === "latest",
      programme,
      news,
      lives,
      cards: knowledge?.cards ?? null,
      tools: featured?.tools ?? [],
      authorClub,
      authorChat: canPreviewClub(cabinet) ? authorChatLink() : null,
      community,
      seen: welcomeSeen(cookie, "club"),
      openedNews: openedNews(cookie),
      openedCourses: openedNews(cookie, "seen_courses"),
      ...homePurchases(orders),
    }),
  );
}
