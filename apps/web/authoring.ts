import { libraryEditor } from "./club-library-editor.js";
import { resourceEditor } from "./resource-editor-page.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { liveFeed } from "../../packages/contracts/live.js";
import { closedPage, sendClosed } from "./admin-shell.js";
import { newsList, newsRoute } from "./announcements-page.js";
import { authorLivePage } from "./author-live-page.js";
import { composeNews } from "./author-news-page.js";
import { editPage, previewBar } from "./author-page.js";
import { authorCourse, contentRoute, uuid } from "./author-routes.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { cabinetOrNull, lessonPolicy } from "./cabinet-shell.js";
import { editorPage } from "./club-guides-page.js";
import { clubAdminPage } from "./club-page.js";
import { previewProgramme, programmeDraft } from "./draft-programme.js";
import { programmePage } from "./learner-page.js";
import { liveRoute, readLives } from "./live-page.js";
import { serveMaterials } from "./materials-page.js";
import {
  programmeEditor,
  readWorkspace,
  summaries,
} from "./programmes-page.js";
import { workPolicy } from "./work-shell.js";

const routes = new RegExp(
  `^/author/(?:courses(?:/${uuid}(?:/lessons/${uuid})?)?|live(?:/${uuid})?|guides(?:/${uuid})?|resources|club-library|club|announcements/new)$`,
);
const pathOf = (req: IncomingMessage) => (req.url ?? "/").split("?")[0] ?? "";
export const isAuthoringRoute = (req: IncomingMessage) =>
  routes.test(pathOf(req));

// Content is built, previewed and published in the author's cabinet only.
export async function serveAuthoring(
  req: IncomingMessage,
  res: ServerResponse,
) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  const cookie = req.headers.cookie ?? "";
  const access = await readAuthorAccess(req.headers.cookie);
  if (access !== 200) {
    sendClosed(res, access);
    return;
  }
  const request = (target: string, body?: string) =>
    fetch(new URL(target, process.env.API_URL), {
      headers: { cookie, "content-type": "application/json" },
      ...(body === undefined ? {} : { method: "POST", body }),
      redirect: "error",
    });
  const send = (body: string, status = 200, policy = workPolicy) =>
    res
      .writeHead(status, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": policy,
      })
      .end(body);
  const missing = (status: number, title: string) =>
    send(closedPage(title, "Вернись к списку и обнови страницу."), status);
  const [, , section, id, , lesson] = path.split("/");
  if (section === "courses" && !id) {
    res.writeHead(303, { Location: contentRoute }).end();
    return;
  }
  if (section === "courses" && lesson) {
    await serveMaterials(req, res, `${contentRoute}/${lesson}`, id);
    return;
  }
  if (section === "club-library") {
    const result = await libraryEditor(cookie, url.searchParams);
    send(result.page, result.status);
    return;
  }
  if (section === "resources") {
    const result = await resourceEditor(cookie, url.searchParams.get("id"));
    send(result.page, result.status);
    return;
  }
  if (section === "club") {
    send(await clubAdminPage(cookie));
    return;
  }
  if (section === "guides") {
    const result = await editorPage(cookie, id ?? null);
    send(result.page, result.status);
    return;
  }
  if (section === "live") {
    const reply = await request("/api/v1" + liveRoute + (id ? "/" + id : ""));
    if (!reply.ok) {
      missing(reply.status, "Эфир недоступен");
      return;
    }
    const workspace = await readWorkspace(request);
    send(
      authorLivePage(
        liveFeed.parse(await reply.json()).items,
        Boolean(id),
        workspace?.targets ?? [],
        url.searchParams.get("preview") === "1",
      ),
    );
    return;
  }
  if (section === "announcements") {
    const [reply, feed] = await Promise.all([
      request("/api/v1/courses?published=1"),
      request("/api/v1" + newsRoute),
    ]);
    if (!reply.ok) {
      missing(reply.status, "Не удалось загрузить курсы");
      return;
    }
    send(
      composeNews(
        z.object({ courses: summaries }).parse(await reply.json()).courses,
        url.searchParams,
        feed.ok ? newsList(await feed.json()) : [],
        await readWorkspace(request).then((w) => w?.targets ?? []),
      ),
    );
    return;
  }
  const reply = await request(
    "/api/v1/courses",
    JSON.stringify({ action: "read", courseId: id }),
  );
  if (!reply.ok) {
    missing(reply.status, "Курс не найден");
    return;
  }
  const result = programmeDraft.parse(await reply.json());
  if (url.searchParams.get("preview") === "1") {
    send(
      programmePage({
        course: previewProgramme(result),
        cabinet: await cabinetOrNull(req.headers.cookie),
        preview: previewBar(authorCourse(result.course.id)),
      }),
      200,
      lessonPolicy,
    );
    return;
  }
  const [workspace, lives] = await Promise.all([
    readWorkspace(request),
    readLives(cookie).catch(() => []),
  ]);
  send(
    editPage({
      title: result.course.title,
      active: "content",
      tabs: true,
      body: programmeEditor(
        result.course,
        result.materials,
        workspace?.guides ?? [],
        lives.filter((e) => e.courseId === result.course.id && !e.started)
          .length,
      ),
    }),
    200,
    lessonPolicy,
  );
}
