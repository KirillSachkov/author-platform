import { z } from "zod";
import { movedEditor } from "./author-routes.js";
import { readAuthorAccess } from "./auth-proxy.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readPostBody } from "./auth-proxy.js";
import {
  backBar,
  homeBar,
  cabinetOrNull,
  cabinetPage,
  knowledgeMenu,
  outsideSite,
  pagePolicy,
  readCabinet,
} from "./cabinet-shell.js";
import { editorPage } from "./club-guides-page.js";
import {
  clubPage,
  clubStep,
  clubStepRoute,
  type ClubStep,
} from "./club-page.js";
import { clubWindow, clubWindowPath } from "./club-window.js";
import { communityView } from "../../packages/contracts/community.js";
import { knowledgeCards } from "./knowledge-reader.js";
import { collectionPage, navigatorPage, readGuides } from "./guides-page.js";
import { onboarding, renderSteps, welcomeSeen } from "./onboarding.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { workPolicy } from "./work-shell.js";

const id = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const collectionRoute = new RegExp(`^/club/collections/(${id})$`);

function messagePage(
  title: string,
  text: string,
  cabinet: Cabinet | null,
  returnTo = "/club",
  bars = backBar("Знания", "/courses/library"),
) {
  const signIn = !cabinet;
  return cabinetPage({
    title,
    cabinet,
    section: "knowledge",
    menu: cabinet ? knowledgeMenu(cabinet, "collections") : [],
    bars: cabinet
      ? backBar("Подборки", "/courses/library?view=collections")
      : bars,
    scripts: ["/community.js"],
    body: `<div class="page cpage narrow"><h1 class="h1">${title}</h1>${signIn ? `<div class="lockcard"><div class="bt">${text}</div><a class="btn btn-acc" href="/account?returnTo=${encodeURIComponent(returnTo)}" style="margin-top: 6px">Войти</a></div>` : `<p class="empty">${text}</p>`}</div>`,
  });
}
// The club's navigation and collections, for those who have them.
async function serveGuides(url: URL, cookie: string, res: ServerResponse) {
  const path = url.pathname;
  const cabinet = await readCabinet(cookie);
  if (!cabinet) {
    res
      .writeHead(401)
      .end(
        messagePage("Клуб", "Войди, чтобы открыть раздел клуба", null, path),
      );
    return;
  }
  const elsewhere = outsideSite(cabinet, path);
  if (elsewhere) {
    res.writeHead(303, { Location: elsewhere }).end();
    return;
  }
  const guides = await readGuides(cookie);
  if (path === "/club/navigation") {
    res.end(
      navigatorPage(guides, cabinet, {
        cards: await knowledgeCards(cookie),
        fromKnowledge: url.searchParams.get("from") === "knowledge",
      }),
    );
    return;
  }
  const wanted = collectionRoute.exec(path)?.[1];
  const collections = guides.filter((g) => g.kind === "collection");
  const at = collections.findIndex((g) => g.id === wanted);
  const found = collections[at];
  if (found)
    res.end(collectionPage(found, cabinet, await knowledgeCards(cookie)));
  else
    res
      .writeHead(404)
      .end(
        messagePage(
          "Подборка не найдена",
          "Её нет среди доступных тебе.",
          cabinet,
        ),
      );
}
async function servePage(
  target: string | null,
  url: URL,
  req: IncomingMessage,
  res: ServerResponse,
) {
  const cookie = req.headers.cookie ?? "";
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", pagePolicy);
  const edit = url.searchParams.get("edit");
  const moved = movedEditor(url);
  if (moved && (await readAuthorAccess(req.headers.cookie)) === 200) {
    res.writeHead(303, { Location: moved }).end();
    return;
  }
  if (!target && edit) {
    const result = await editorPage(cookie, edit === "1" ? null : edit);
    res.setHeader("Content-Security-Policy", workPolicy);
    res.writeHead(result.status).end(result.page);
    return;
  }
  if (!target) {
    res.end(await clubPage(cookie, url.searchParams.get("notice")));
    return;
  }
  const cabinet = await cabinetOrNull(cookie);
  if (!cabinet) {
    res
      .writeHead(401)
      .end(
        messagePage(
          "Сообщество",
          "Войди, чтобы открыть группу",
          null,
          url.pathname,
          homeBar(null),
        ),
      );
    return;
  }
  res.end(
    cabinetPage({
      title: "Сообщество",
      cabinet,
      section: "home",
      bars: homeBar(cabinet),
      scripts: ["/community.js"],
      body: `<div class="page cpage narrow"><h1 class="h1">Сообщество</h1>${onboarding("target-" + target)}</div>`,
    }),
  );
}
async function serveClubWindow(cookie: string, res: ServerResponse) {
  const reply = await fetch(
    new URL("/api/v1/community/club", process.env.API_URL),
    {
      headers: { cookie },
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    },
  );
  if (!reply.ok) {
    res.writeHead(reply.status).end();
    return;
  }
  const view = clubWindow(communityView.parse(await reply.json()));
  if (view === undefined) res.writeHead(503).end();
  else if (view === null) res.writeHead(204).end();
  else {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(view);
  }
}
async function stepsNavigation(scope: string, cookie: string) {
  if (scope.startsWith("target-")) return null;
  const course = scope === "club" ? undefined : scope;
  const guides = await readGuides(cookie, course).catch(() => []);
  if (!guides.some((g) => g.kind === "navigation")) return null;
  return course ? `/courses/${course}/navigation` : "/club/navigation";
}
export async function serveCommunity(
  req: IncomingMessage,
  res: ServerResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  if (
    req.method === "GET" &&
    (path === "/club/navigation" || collectionRoute.test(path))
  ) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", pagePolicy);
    await serveGuides(url, req.headers.cookie ?? "", res);
    return;
  }
  const step = clubStepRoute.exec(path)?.[1] as ClubStep | undefined;
  if (req.method === "GET" && step) {
    const page = await clubStep(step, req.headers.cookie ?? "");
    // Turned off or unlinked already, in another tab or by the bank.
    if (!page) {
      res.writeHead(303, { Location: "/club" }).end();
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", pagePolicy);
    res.end(page);
    return;
  }
  if (
    req.method === "GET" &&
    (path === "/club" || path.startsWith("/communities/"))
  ) {
    const target =
      path === "/club"
        ? null
        : z.uuid().toLowerCase().safeParse(path.slice("/communities/".length));
    if (target && !target.success) {
      res.writeHead(404).end();
      return;
    }
    await servePage(target?.data ?? null, url, req, res);
    return;
  }
  const route =
    /^\/api\/v1\/community\/(club|(?:target-)?[a-f0-9-]{36})(?:\/(?:steps|window|[a-f0-9-]{36}))?$/.exec(
      req.url ?? "",
    );
  const scope = route?.[1];
  if (!scope) {
    res.writeHead(404).end();
    return;
  }
  const fragment = path.endsWith("/steps");
  let body;
  if (req.method === "POST" && !fragment) {
    body = await readPostBody(req, res);
    if (body === undefined) return;
  } else if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  if (path === clubWindowPath && req.method === "GET") {
    await serveClubWindow(req.headers.cookie ?? "", res);
    return;
  }
  const response = await fetch(
    new URL(fragment ? path.slice(0, -6) : path, process.env.API_URL),
    {
      headers: {
        Cookie: req.headers.cookie ?? "",
        "Content-Type": "application/json",
      },
      ...(body === undefined ? {} : { method: "POST", body }),
      redirect: "error",
      // The server asks Telegram for each community and reports a silent one itself.
      signal: AbortSignal.timeout(30000),
    },
  );
  res.setHeader(
    "Content-Type",
    fragment ? "text/html; charset=utf-8" : "application/json",
  );
  if (fragment && response.ok) {
    const { cookie } = req.headers;
    const widget = scope === "club" && req.headers["x-club-widget"] === "1";
    res.setHeader("Cache-Control", "private, no-store");
    res.end(
      renderSteps(await response.json(), {
        scope:
          scope === "club"
            ? "club"
            : scope.startsWith("target-")
              ? "target"
              : "course",
        seen: welcomeSeen(cookie, scope),
        widget,
        navigation: widget ? null : await stepsNavigation(scope, cookie ?? ""),
      }),
    );
    return;
  }
  const answer = await response.text();
  res.writeHead(response.status).end(answer);
}
