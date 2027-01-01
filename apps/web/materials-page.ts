import { placementQuery } from "./resource-placement.js";
import {
  componentLinks,
  libraryPath,
  type ComponentLink,
} from "../../packages/contracts/club-library.js";
import { resourceBundle } from "./resource-tile.js";
import { lessonCard } from "./tool-card.js";
import {
  resourceWorkspace,
  type PublishedResource,
} from "../../packages/contracts/resources.js";
import { fallbackCover } from "./catalogue-cover.js";
import { linkedRecording } from "./linked-recording.js";
import { lessonMarkdown, lessonMarkdownRenderer } from "./lesson-markdown.js";
import { lessonPage } from "./material-page.js";
import { previewProgramme, programmeDraft } from "./draft-programme.js";
import { previewBar } from "./author-page.js";
import { materialEditor } from "./material-editor.js";
import { workPolicy, workVideoPolicy } from "./work-shell.js";
import { guideWorkspace } from "../../packages/contracts/club-guides.js";
import { lessonInfo } from "../../packages/contracts/programmes.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  draft,
  materialPath,
  materialLimit,
  type BlockBody,
  type Draft,
} from "../../packages/contracts/materials.js";
import { contentPage } from "./admin-content-page.js";
import { closedPage } from "./admin-shell.js";
import { readPostBody } from "./auth-proxy.js";
import { escapeHtml as h } from "./html.js";
import { icon } from "./graphics.js";
import { imageSizes, largestImage } from "./image-sizes.js";
import { cabinetOrNull, clock, lessonPolicy } from "./cabinet-shell.js";
import {
  publicationFact,
  type PublicationFact,
} from "../../packages/contracts/learning.js";

const home = "/author/materials";
const usage = z.object({
  title: z.string(),
  route: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/#_-]+$/),
});
const matches = z.object({
  matches: z.array(
    usage.extend({
      fragments: z.array(
        z.object({
          blockId: z.uuid(),
          before: z.string().nullable(),
          text: z.string(),
          after: z.string().nullable(),
        }),
      ),
    }),
  ),
});
export function isMaterialRoute(req: IncomingMessage) {
  return /^\/(?:author\/materials(?:$|[/?])|api\/v1\/materials(?:$|\/))/.test(
    req.url ?? "",
  );
}
function formattedText(source: string) {
  const groups: { list: boolean; lines: string[] }[] = [];
  let group: (typeof groups)[number] | undefined;
  for (const raw of source.split(/\r?\n/)) {
    if (!raw.trim()) {
      group = undefined;
      continue;
    }
    const list = raw.startsWith("- ");
    if (group?.list !== list) {
      group = { list, lines: [] };
      groups.push(group);
    }
    const line = h(list ? raw.slice(2) : raw).replace(
      /(\*\*|\*)([^*]+?)\1/g,
      (_, mark: string, value: string) =>
        mark === "**" ? `<strong>${value}</strong>` : `<em>${value}</em>`,
    );
    group.lines.push(line);
  }
  return groups
    .map(({ list, lines }) =>
      list
        ? `<ul><li>${lines.join("</li><li>")}</li></ul>`
        : `<p>${lines.join("<br>")}</p>`,
    )
    .join("");
}

function videoPoster(
  material: Draft,
  assetBase: string,
  preview: boolean,
  fact?: PublicationFact,
) {
  const images = material.blocks.flatMap(({ body }) =>
    body.kind === "image" ? [body] : [],
  );
  const image =
    images.find((i) => i.cover)?.assetId ?? fact?.image ?? images[0]?.assetId;
  if (!image) return fallbackCover(material.title, material.id, "player");
  const url = `${assetBase}/${material.id}/assets/${image}`;
  // Drafts have only the original. Reader URLs keep the current lesson's access checks.
  const source = preview
    ? `src="${url}"`
    : imageSizes(url, "(max-width: 800px) 100vw, 800px");
  return `<img alt="" fetchpriority="high" ${source}>`;
}

// Texts of lessons lead to their recording by this name, whatever player shows it.
function videoBlock(
  id: string,
  title: string,
  named: boolean,
  poster: string,
  fact?: PublicationFact,
) {
  const position = fact?.position ?? 0;
  const total = fact?.seconds ?? 0;
  const percent = total
    ? Math.min(100, Math.round((100 * position) / total))
    : 0;
  const elapsed = position ? `Остановился на ${clock(position)}` : clock(0);
  return `<section class="video-block" id="video-${id}" data-recording-player data-block="${id}" aria-label="${title}">${named ? '<span id="видеозапись"></span>' : ""}<div class="video"><div data-player></div><div data-video-cover>${poster}<button type="button" class="vplay" aria-label="Воспроизвести">${icon("play", 34)}</button><div class="vfoot"><div class="mono vtime"><span>${elapsed}</span><span>${total ? clock(total) : ""}</span></div><span class="vbar"><span style="width: ${percent}%"></span></span></div></div></div><div class="verr" data-video-error role="alert" hidden>${icon("alert", 28)}<div class="bt">Видео не загрузилось</div><button type="button" class="btn btn-acc">Повторить</button></div><p class="sr" data-player-status role="status"></p></section>`;
}
function lessonImage(
  body: Extract<BlockBody, { kind: "image" }>,
  base: string,
) {
  const url = base + "/" + body.assetId;
  const alt = `alt="${h(body.text)}"`;
  // The author sees the originals of a draft.
  const published = !base.startsWith(materialPath + "/");
  if (!body.portraitAssetId)
    return `<img ${published ? imageSizes(url, "(max-width: 800px) 100vw, 800px") : `src="${url}"`} ${alt}>`;
  // The figure takes the natural width of a pair, so both keep one size.
  const portrait = base + "/" + body.portraitAssetId;
  return published
    ? `<picture><source media="(max-width: 640px)" srcset="${largestImage(portrait)}"><img src="${url}" srcset="${largestImage(url)}" ${alt}></picture>`
    : `<picture><source media="(max-width: 640px)" srcset="${portrait}"><img src="${url}" ${alt}></picture>`;
}
function fileSize(bytes: number | null | undefined) {
  if (!bytes) return "";
  const kb = bytes / 1024;
  return kb < 1024
    ? Math.max(1, Math.round(kb)) + " КБ"
    : (kb / 1024).toLocaleString("ru", { maximumFractionDigits: 1 }) + " МБ";
}
// The published edition in the order the author gave its blocks.
export function lessonContent(
  material: Draft,
  assetBase: string,
  fact?: PublicationFact,
  sizes: Record<string, number | null> = {},
  mode: "reader" | "delivery" | "preview" = "reader",
  resources: PublishedResource[] = [],
  components: ComponentLink[] = [],
  source = "/lessons/" + material.id,
) {
  const cards = new Map(resources.map((r) => [r.id, r]));
  const placements: { resource: PublishedResource; note: string }[] = [];
  const preview = mode === "preview";
  const renderMarkdown = lessonMarkdownRenderer(
    material.blocks.flatMap(({ body }) =>
      body.kind === "text" && body.style === "markdown" ? [body.text] : [],
    ),
  );
  const firstVideo = material.blocks.find((b) => b.body.kind === "video")?.id;
  const poster = firstVideo
    ? videoPoster(material, assetBase, preview, fact)
    : "";
  const out: string[] = [];
  let files: string[] = [];
  const single =
    material.blocks.filter((b) => b.body.kind === "file").length === 1;
  const flush = () => {
    if (files.length)
      out.push(`<div class="rows attach">${files.join("")}</div>`);
    files = [];
  };
  for (const { id, body } of material.blocks) {
    if (body.kind === "image" && body.cover) continue;
    if (body.kind === "clubComponent") {
      const link = components.find(
        (c) =>
          c.bundleId === body.bundleId && c.componentId === body.componentId,
      );
      if (link) {
        flush();
        const href = preview
          ? `/author/club-library?id=${link.bundleId}&amp;version=${link.bundleVersion}`
          : `/club-library/set/${link.bundleId}/${link.componentId}` +
            h(placementQuery(source, id));
        out.push(
          `<div class="rows" id="${id}"><a class="row" href="${href}"><span class="ic ic-mut">${icon("template", 18)}</span><span class="rt"><span class="rtitle">${h(link.title)} · ${link.version}</span><span class="rsub">${h(link.bundleTitle)} · ${link.bundleVersion}</span><span class="rsub">${h(body.text)}</span></span>${icon("chevron", 18)}</a></div>`,
        );
      }
      continue;
    }
    if (body.kind === "resource") {
      const resource = cards.get(body.resourceId);
      if (resource) {
        flush();
        placements.push({ resource, note: body.text });
        out.push(
          `<section class="lesson-resource" id="${id}">${lessonCard(resource, preview ? "/author/resources?id=" + resource.id : "/courses/resources/" + resource.id + placementQuery(source, id), body.text)}</section>`,
        );
      }
      continue;
    }
    if (preview || body.kind !== "file") flush();
    const wrap = preview && !(body.kind === "text" && body.style === "step");
    if (wrap) out.push(`<section id="${id}">`);
    const text = h(body.text);
    switch (body.kind) {
      case "video":
        out.push(
          preview
            ? `<div class="video-block" aria-label="${h(body.text)}"><span class="sr">${h(body.text)}</span><div class="video"><div data-player data-frame></div><div data-video-cover>${poster}<button type="button" class="vplay" data-draft-player="${id}" data-lesson="${material.id}" aria-label="Открыть видеозапись">${icon("play", 34)}</button><div class="vfoot"></div></div></div></div>`
            : videoBlock(id, text, id === firstVideo, poster, fact),
        );
        break;
      case "file": {
        const asset = `${assetBase}/${material.id}/assets/${body.assetId}`;
        const size = fileSize(sizes[body.assetId]);
        const leading = fact?.kind === "file" && single;
        if (leading)
          out.push(
            `<div class="filecard"><span class="ic ic-mut">${icon("clip")}</span><span class="rt"><span class="rtitle">${text}</span>${size ? `<span class="mono mutc">${size}</span>` : ""}</span></div><a class="btn btn-pri" aria-label="Скачать «${text}»" download="${text}" href="${asset}">${icon("download", 18)}Скачать</a>`,
          );
        else
          files.push(
            `<a class="row" download="${text}" href="${asset}"><span class="ic ic-mut">${icon("clip")}</span><span class="rt"><span class="rtitle">${text}</span><span class="rsub">${size || "Файл этого урока"}</span></span>${icon("download", 18, { cls: "mutc" })}</a>`,
          );
        break;
      }
      case "text":
        if (body.style === "step") {
          out.push(
            `<div class="lesson-question"${preview ? ` id="${id}"` : ""}><span><small>Вы</small>${text}</span>${icon("profile")}</div>`,
          );
        } else if (body.style === "markdown")
          out.push(
            (!preview
              ? linkedRecording(
                  material.id,
                  id,
                  material.title,
                  body.text,
                  mode === "reader",
                )
              : undefined) ?? renderMarkdown(body.text),
          );
        else if (body.style === "formatted")
          out.push(
            formattedText(body.text)
              .replaceAll("<p>", '<p class="body">')
              .replaceAll("<ul>", '<ul class="body">'),
          );
        else if (body.style === "heading") out.push(`<h2>${text}</h2>`);
        else if (body.style === "quote")
          out.push(`<blockquote class="callout">${text}</blockquote>`);
        else
          out.push(`<p class="body" style="white-space: pre-line">${text}</p>`);
        break;
      case "image":
        out.push(
          `<figure><div class="fig">${lessonImage(body, `${assetBase}/${material.id}/assets`)}</div><figcaption class="figcap">${text}</figcaption></figure>`,
        );
        break;
      case "diagram":
        out.push(`<pre>\n${text}</pre>`);
        break;
      case "interactive":
        out.push(
          `<details class="callout"><summary><b>${text}</b></summary><p style="margin-top: 8px">${h(body.answer)}</p></details>`,
        );
        break;
      case "reference":
        out.push(
          `<div class="rows"><a class="row" href="/lessons/${body.target}${preview ? "?preview=1" : ""}"><span class="ic ic-mut">${icon("doc", 18)}</span><span class="rt"><span class="rtitle">${text}</span></span>${icon("chevron", 18, { cls: "mutc" })}</a></div>`,
        );
    }
    if (wrap) {
      flush();
      out.push("</section>");
    }
  }
  flush();
  return out.join("") + resourceBundle(placements);
}

export function view(
  body: BlockBody,
  material: string,
  assetBase = materialPath,
  lessonBase = home,
  referenceQuery = "",
) {
  const text = h(body.text);
  switch (body.kind) {
    case "text":
      if (body.style === "step") return `<h3>${text}</h3>`;
      if (body.style === "markdown") return lessonMarkdown(body.text);
      if (body.style === "formatted") return formattedText(body.text);
      return body.style === "heading"
        ? `<h2>${text}</h2>`
        : body.style === "quote"
          ? `<blockquote>${text}</blockquote>`
          : `<p style="white-space:pre-line">${text}</p>`;
    case "video":
      return `<h3>${text}</h3>`;
    case "diagram":
      return `<pre>
${text}</pre>`;
    case "file":
      return `<a download="${text}" href="${assetBase}/${material}/assets/${body.assetId}">${text}</a>`;
    case "image":
      return `<figure>${lessonImage(body, `${assetBase}/${material}/assets`)}<figcaption>${text}</figcaption></figure>`;
    case "interactive":
      return `<details><summary>${text}</summary><p>${h(body.answer)}</p></details>`;
    case "clubComponent":
    case "resource":
      return `<p>${text}</p>`;
    case "reference":
      return `<a href="${lessonBase}/${body.target}${referenceQuery}">${text}</a>`;
  }
}
export async function serveMaterials(
  req: IncomingMessage,
  res: ServerResponse,
  route = req.url ?? home,
  courseId?: string,
) {
  const url = new URL(route, "http://localhost");
  const headers = new Headers({ Cookie: req.headers.cookie ?? "" });
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (url.pathname.startsWith(materialPath)) {
    const write = req.method === "POST" && req.url === materialPath;
    if (
      !write &&
      !(
        req.method === "GET" &&
        /^\/api\/v1\/materials\/[\da-f-]{36}\/assets\/[\da-f-]{36}$/.test(
          req.url ?? "",
        )
      )
    ) {
      res.writeHead(404).end();
      return;
    }
    const body = write
      ? await readPostBody(req, res, materialLimit)
      : undefined;
    if (write && body === undefined) {
      req.resume();
      return;
    }
    headers.set("Content-Type", "application/json");
    const reply = await fetch(new URL(url.pathname, process.env.API_URL), {
      headers,
      method: write ? "POST" : "GET",
      ...(body === undefined ? {} : { body }),
      redirect: "error",
      signal: AbortSignal.timeout(write ? 60000 : 30000),
    });
    const policy = reply.headers.get("content-security-policy");
    if (policy) res.setHeader("Content-Security-Policy", policy);
    const disposition = reply.headers.get("content-disposition");
    if (disposition) res.setHeader("Content-Disposition", disposition);
    const answer = Buffer.from(await reply.arrayBuffer());
    res
      .writeHead(reply.status, {
        "Content-Type": reply.headers.get("content-type") ?? "application/json",
      })
      .end(answer);
    return;
  }
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  const id = url.pathname.slice(home.length + 1);
  const query = url.searchParams.get("q") ?? "";
  if (url.pathname !== home && !z.uuid().safeParse(id).success) {
    res.writeHead(404).end();
    return;
  }
  headers.set("Content-Type", "application/json");
  const reply = await fetch(new URL(materialPath, process.env.API_URL), {
    headers,
    method: "POST",
    body: JSON.stringify(
      id ? { action: "read", materialId: id } : { action: "search", query },
    ),
    signal: AbortSignal.timeout(15000),
  });
  res.statusCode = reply.status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  if (!reply.ok) {
    const title =
      reply.status === 401
        ? "Войди в кабинет"
        : reply.status === 403
          ? "Доступ только для автора"
          : reply.status === 404
            ? "Материал не найден"
            : "Не удалось открыть материалы";
    res.setHeader("Content-Security-Policy", workPolicy);
    res.end(closedPage(title, "Этот раздел открыт автору после входа."));
    return;
  }
  if (!id) {
    const found = matches.parse(await reply.json()).matches;
    res.setHeader("Content-Security-Policy", workPolicy);
    res.end(
      await contentPage(req.headers.cookie ?? "", url.searchParams, found),
    );
    return;
  }
  const {
    draft: row,
    usages,
    publication,
    courses,
    detached,
    variants,
  } = z
    .object({
      draft,
      usages: z.array(usage),
      publication: lessonInfo.optional(),
      variants: z
        .array(
          z.object({ id: z.uuid(), block: z.uuid(), filename: z.string() }),
        )
        .default([]),
      detached: z
        .array(z.object({ id: z.uuid(), filename: z.string() }))
        .default([]),
      courses: z.array(usage).default([]),
    })
    .parse(await reply.json());
  const origin = new URL(req.url ?? home, "http://localhost");
  const inCourse = courses.find((c) => c.route === "/courses/" + courseId);
  if (courseId && !inCourse) {
    res.writeHead(404).end("Материал не найден в программе");
    return;
  }
  const post = (path: string, body: unknown) =>
    fetch(new URL(path, process.env.API_URL), {
      headers,
      method: "POST",
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    })
      .then(async (r): Promise<unknown> => (r.ok ? await r.json() : null))
      .catch(() => null);
  const preview = origin.searchParams.get("preview") === "1";
  const hasResources = row.blocks.some((b) => b.body.kind === "resource");
  const hasComponents = row.blocks.some((b) => b.body.kind === "clubComponent");
  const components =
    preview && !hasComponents
      ? []
      : z
          .object({ components: componentLinks })
          .safeParse(
            await post(libraryPath + "/author", { action: "components" }),
          ).data?.components;
  if (!components && hasComponents) {
    res.statusCode = 503;
    res.setHeader("Content-Security-Policy", workPolicy);
    res.end(
      closedPage(
        "Не удалось загрузить компоненты клуба",
        "Обнови страницу перед публикацией.",
      ),
    );
    return;
  }
  const cards =
    preview && !hasResources
      ? []
      : resourceWorkspace.safeParse(
          await post("/api/v1/courses/resources", { action: "resources" }),
        ).data?.resources;
  if (!cards && hasResources) {
    res.statusCode = 503;
    res.setHeader("Content-Security-Policy", workPolicy);
    res.end(
      closedPage(
        "Не удалось загрузить инструменты",
        "Обнови страницу перед публикацией.",
      ),
    );
    return;
  }
  const resources = (cards ?? []).flatMap(({ id, published }) =>
    published ? [{ ...published, id }] : [],
  );
  if (preview) {
    let programme = null;
    if (courseId) {
      const response = await fetch(
        new URL("/api/v1/courses", process.env.API_URL),
        {
          headers,
          method: "POST",
          body: JSON.stringify({ action: "read", courseId }),
          signal: AbortSignal.timeout(15000),
        },
      );
      if (!response.ok) {
        res.writeHead(response.status).end("Не удалось открыть программу");
        return;
      }
      programme = previewProgramme(programmeDraft.parse(await response.json()));
    }
    const cabinet = await cabinetOrNull(req.headers.cookie);
    res.setHeader("Content-Security-Policy", lessonPolicy);
    const content = lessonContent(
      row,
      materialPath,
      undefined,
      {},
      "preview",
      resources,
      components,
    );
    res.end(
      lessonPage({
        title: row.title,
        id,
        routeCourse: courseId ?? null,
        programme,
        cabinet,
        content,
        signIn: "/account",
        completed: null,
        saved: null,
        preview: previewBar(origin.pathname),
      }),
    );
    return;
  }
  const [programme, workspace, reader] = await Promise.all([
    courseId
      ? post("/api/v1/courses", { action: "read", courseId }).then(
          (r) => programmeDraft.safeParse(r).data?.course,
        )
      : null,
    post("/api/v1/courses/club/guides", { action: "list" }).then(
      (r) => guideWorkspace.safeParse(r).data,
    ),
    publication?.released
      ? fetch(new URL("/api/v1/lessons/" + id, process.env.API_URL), {
          headers,
          signal: AbortSignal.timeout(15000),
        })
          .then(async (r): Promise<unknown> => (r.ok ? await r.json() : null))
          .catch(() => null)
      : null,
  ]);
  res.setHeader("Content-Security-Policy", workVideoPolicy);
  res.end(
    materialEditor({
      resources,
      components: components ?? [],
      material: row,
      publication,
      usages,
      courses,
      variants,
      detached,
      programme:
        programme ??
        (inCourse && courseId
          ? { id: courseId, title: inCourse.title, version: 0, entries: [] }
          : null),
      workspace: workspace ?? null,
      fact: z.object({ fact: publicationFact }).safeParse(reader).data?.fact,
      route: origin.pathname,
      view,
    }),
  );
}
