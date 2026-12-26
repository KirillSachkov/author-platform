import { currentCourse } from "./home-blocks.js";
import { welcomeSeen } from "./onboarding.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { communityView } from "../../packages/contracts/community.js";
import {
  knowledgeView,
  learnerProgrammeReply,
  libraryReply,
} from "../../packages/contracts/learning.js";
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
import { readGuides } from "./guides-page.js";
import { homePage, personalHomePage } from "./home-page.js";
import { paymentStrip, readOrders } from "./orders.js";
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
  const query = new URL(req.url ?? "/", "http://localhost").searchParams;
  const tab = query.get("tab");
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
        payment: paymentStrip(orders),
      }),
    );
    return;
  }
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
  const course = currentCourse(cabinet.courses);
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
      api("courses/library", cookie).then(
        (v) => libraryReply.parse(v).botFiles,
      ),
    ),
    member ? part(readGuides(cookie)) : null,
    part(
      api(member ? "community/club" : "community/mine", cookie).then((v) =>
        communityView.parse(v),
      ),
    ),
    part(readOrders(cookie)),
  ]);
  res.end(
    homePage({
      cabinet,
      programme,
      news: news?.slice(0, 6) ?? null,
      lives,
      cards: knowledge?.cards ?? null,
      files,
      guides: guides ?? [],
      authorClub,
      community,
      seen: welcomeSeen(cookie, "club"),
      openedNews: openedNews(cookie),
      payment: paymentStrip(orders),
    }),
  );
}
