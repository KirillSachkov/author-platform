import { lessonPage } from "./learner-page.js";
import { previewProgramme, programmeDraft } from "./draft-programme.js";
import { composeLink } from "./announcements-page.js";
import {
  authorPage,
  authorModes,
  previewBar,
  renameForm,
} from "./author-page.js";
import {
  courseSummary,
  lessonInfo,
} from "../../packages/contracts/programmes.js";
import { videoForm } from "./video-form.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  draft,
  materialPath,
  materialLimit,
  type BlockBody,
  type Draft,
} from "../../packages/contracts/materials.js";
import { readPostBody } from "./auth-proxy.js";
import { escapeHtml as h } from "./html.js";
import { icon } from "./graphics.js";
import { cabinetOrNull, clock, pagePolicy } from "./cabinet-shell.js";
import type { PublicationFact } from "../../packages/contracts/learning.js";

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

function videoBlock(id: string, title: string, fact?: PublicationFact) {
  const position = fact?.position ?? 0;
  const total = fact?.seconds ?? 0;
  const percent = total
    ? Math.min(100, Math.round((100 * position) / total))
    : 0;
  const tag = position
    ? `<span class="mono vtag">Остановился на ${clock(position)}</span>`
    : `<span class="mono" style="color: oklch(0.85 0.01 115)">Видео${total ? " · " + clock(total) : ""}</span>`;
  return `<section class="video-block" id="video-${id}" data-recording-player data-block="${id}" aria-label="${title}"><div class="video"><div data-player></div><div data-video-cover>${tag}<button type="button" class="vplay" aria-label="Воспроизвести">${icon("play", 24)}</button><div class="vfoot"><span class="vbar" style="margin-top: 0"><span style="width: ${percent}%"></span></span><div class="mono vtime"><span>${clock(position)}</span><span>${total ? clock(total) : ""}</span></div></div></div></div><div class="verr" data-video-error role="alert" hidden>${icon("alert", 28)}<div class="bt">Видео не загрузилось</div><button type="button" class="btn btn-acc">Повторить</button></div><p class="sr" data-player-status role="status"></p></section>`;
}
// The published edition in the order the author gave its blocks.
export function lessonContent(
  material: Draft,
  assetBase: string,
  fact?: PublicationFact,
) {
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
    if (body.kind !== "file") flush();
    const text = h(body.text);
    switch (body.kind) {
      case "video":
        out.push(videoBlock(id, text, fact));
        break;
      case "file": {
        const asset = `${assetBase}/${material.id}/assets/${body.assetId}`;
        const leading = fact?.kind === "file" && single;
        if (leading)
          out.push(
            `<div class="filecard"><span class="ic ic-mut">${icon("clip")}</span><span class="rt"><span class="rtitle">${text}</span></span></div><a class="btn btn-pri" download="${text}" href="${asset}">${icon("download", 18)}Скачать</a>`,
          );
        else
          files.push(
            `<a class="row" download="${text}" href="${asset}"><span class="ic ic-mut">${icon("clip")}</span><span class="rt"><span class="rtitle">${text}</span><span class="rsub">Файл этого урока</span></span>${icon("download", 18, { cls: "mutc" })}</a>`,
          );
        break;
      }
      case "text":
        if (body.style === "formatted")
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
          `<figure><div class="fig"><img src="${assetBase}/${material.id}/assets/${body.assetId}" alt="${text}"></div><figcaption class="figcap">${text}</figcaption></figure>`,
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
          `<div class="rows"><a class="row" href="/lessons/${body.target}"><span class="ic ic-mut">${icon("doc", 18)}</span><span class="rt"><span class="rtitle">${text}</span></span>${icon("chevron", 18, { cls: "mutc" })}</a></div>`,
        );
    }
  }
  flush();
  return out.join("");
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
      return `<figure><img src="${assetBase}/${material}/assets/${body.assetId}" alt="${text}"><figcaption>${text}</figcaption></figure>`;
    case "interactive":
      return `<details><summary>${text}</summary><p>${h(body.answer)}</p></details>`;
    case "reference":
      return `<a href="${lessonBase}/${body.target}${referenceQuery}">${text}</a>`;
  }
}
const kinds = {
  text: "Текст",
  video: "Видеозапись",
  diagram: "Текстовая диаграмма",
  file: "Файл для скачивания",
  image: "Изображение или графика",
  interactive: "Вопрос с ответом",
  reference: "Ссылка на материал",
};
function editor(material: string, b?: Draft["blocks"][number]) {
  const body = b?.body;
  const options = (items: Record<string, string>, current: string) =>
    Object.entries(items)
      .map(
        ([k, v]) =>
          `<option value="${k}" ${k === current ? "selected" : ""}>${v}</option>`,
      )
      .join("");
  return `<details><summary>${b ? "Редактировать блок" : "Добавить блок"}</summary><form data-material="${material}" data-block="${b?.id ?? ""}" data-version="${b?.version ?? 0}" data-asset="${body?.kind === "image" || body?.kind === "file" ? body.assetId : ""}"><label>Тип блока <select name="kind">${options(kinds, body?.kind ?? "text")}</select></label><label>Текст или подпись<textarea name="text" required maxlength="16000">
${h(body?.text ?? "")}</textarea></label><label data-kind="text">Начертание <select name="style">${options({ paragraph: "Абзац", heading: "Заголовок", quote: "Цитата", formatted: "Форматированный текст" }, body?.kind === "text" ? body.style : "paragraph")}</select><small data-format-help>**Жирный**, *курсив*, строка с «- » добавляет пункт списка.</small></label><label data-kind="image">Файл PNG, JPEG или WebP до 2 МБ <input type="file" name="file" accept="image/png,image/jpeg,image/webp"></label><label data-kind="file">Вложение до 2 МБ <input type="file" name="attachment"></label><label data-kind="interactive">Ответ<textarea name="answer">${body?.kind === "interactive" ? h(body.answer) : ""}</textarea></label><label data-kind="reference">ID материала <input name="target" value="${body?.kind === "reference" ? body.target : ""}"></label><button>Сохранить блок</button></form></details>`;
}
function moveControls(material: Draft, index: number, blockId: string) {
  const blocks = material.blocks;
  const move = (label: string, before: string | null) =>
    `<form data-material="${material.id}" data-block="${blockId}" data-before="${before ?? ""}"><button>${label}</button></form>`;
  const previous = blocks[index - 1];
  return (
    (previous ? move("Переместить выше", previous.id) : "") +
    (index + 1 < blocks.length
      ? move("Переместить ниже", blocks[index + 2]?.id ?? null)
      : "")
  );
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
    });
    const disposition = reply.headers.get("content-disposition");
    if (disposition) res.setHeader("Content-Disposition", disposition);
    res
      .writeHead(reply.status, {
        "Content-Type": reply.headers.get("content-type") ?? "application/json",
      })
      .end(Buffer.from(await reply.arrayBuffer()));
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
  });
  res.statusCode = reply.status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self' https://*.kinescope.io; form-action 'self'; base-uri 'none'; frame-src https://kinescope.io https://*.kinescope.io; frame-ancestors 'none'",
  );
  if (!reply.ok) {
    const title =
      reply.status === 401
        ? "Войди в кабинет"
        : reply.status === 403
          ? "Доступ только для автора"
          : reply.status === 404
            ? "Материал не найден"
            : "Не удалось открыть материалы";
    res.end(
      `<!doctype html><html lang="ru"><meta charset="utf-8"><title>${title}</title><h1>${title}</h1><a href="/account">Личный кабинет</a></html>`,
    );
    return;
  }
  if (!id) {
    const listing = await fetch(
      new URL("/api/v1/courses", process.env.API_URL),
      { headers, method: "POST", body: JSON.stringify({ action: "list" }) },
    ).catch(() => null);
    const programmes = listing?.ok
      ? z
          .object({ courses: z.array(courseSummary) })
          .parse(await listing.json()).courses
      : null;
    const rows = matches.parse(await reply.json()).matches;
    res.end(
      authorPage(
        "Контент",
        `<div class="author-layout"><section><h2>Курсы</h2><div class="author-panel">${programmes?.map((c) => `<p><a href="/courses/${c.id}">${h(c.title)}</a></p>`).join("") || (programmes ? "Курсов пока нет." : "Не удалось загрузить программы.")}<form id="create-course"><label>Название курса <input name="title" required maxlength="200"></label><button>Создать программу</button></form></div><h2>Материалы</h2><form method="get"><label>Поиск по материалам <input type="text" name="q" maxlength="200" value="${h(query)}"></label><button>Найти</button></form>${
          rows
            .map(
              (r) =>
                `<article><a href="${h(r.route)}">${h(r.title)}</a>${r.fragments
                  .map(
                    (f) =>
                      `<p><a href="${h(r.route)}#${f.blockId}">${[
                        f.before,
                        f.text,
                        f.after,
                      ]
                        .filter(Boolean)
                        .map((s) => h(s ?? ""))
                        .join(" · ")}</a></p>`,
                  )
                  .join("")}</article>`,
            )
            .join("") || "<p>Материалов не найдено.</p>"
        }</section><aside class="author-panel"><h2>Новый материал</h2><form data-create><label>Название нового материала <input type="text" required maxlength="200" name="title"></label><button>Создать черновик</button></form></aside></div>`,
      ),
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
  const backlink = inCourse
    ? `<p><a href="${h(inCourse.route)}">‹ ${h(inCourse.title)}</a></p>`
    : "";
  const preview = origin.searchParams.get("preview") === "1";
  const controls = authorModes(origin.pathname, preview);
  if (preview) {
    let programme = null;
    if (courseId) {
      const response = await fetch(
        new URL("/api/v1/courses", process.env.API_URL),
        {
          headers,
          method: "POST",
          body: JSON.stringify({ action: "read", courseId }),
        },
      );
      if (!response.ok) {
        res.writeHead(response.status).end("Не удалось открыть программу");
        return;
      }
      programme = previewProgramme(programmeDraft.parse(await response.json()));
    }
    const cabinet = await cabinetOrNull(req.headers.cookie);
    res.setHeader("Content-Security-Policy", pagePolicy);
    const content = row.blocks
      .map((b) => {
        const one = lessonContent({ ...row, blocks: [b] }, materialPath);
        return `<section id="${b.id}">${b.body.kind === "video" ? `${view(b.body, id, materialPath, "/lessons", "?preview=1")}<button type="button" class="btn btn-sec" data-draft-player="${b.id}" data-lesson="${id}">Открыть видеозапись</button>` : one.replaceAll('href="/lessons/' + (b.body.kind === "reference" ? b.body.target : "") + '"', (found) => found.slice(0, -1) + '?preview=1"')}</section>`;
      })
      .join("");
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
        author: false,
        preview: previewBar(origin.pathname),
      }),
    );
    return;
  }
  res.end(
    authorPage(
      row.title,
      `${backlink}<div class="author-layout"><section>${publication ? renameForm(row.title, { id, version: publication.version }) : ""}<p class="author-summary">Черновик · <small>ID ${row.id}</small></p>${row.blocks.map((b, index) => `<article id="${b.id}">${view(b.body, id)}${b.body.kind === "video" ? videoForm(id, b.id, b.version) : ""}${b.alternatives.length ? `<section><h3>Конфликт версий</h3><p>Сохранённые варианты. Внеси выбранный вариант в редактор блока.</p>${b.alternatives.map((alt) => view(alt, id) + editor(id, { ...b, body: alt })).join("")}</section>` : ""}${editor(id, b)}<div class="author-actions">${moveControls(row, index, b.id)}</div></article>`).join("") || "<p>В черновике пока нет блоков.</p>"}${editor(id)}</section><aside class="author-panel">${publication ? `<section><h2>Публикация урока</h2>${publication.privacyPending ? `<form id="sync-video-privacy" data-material-id="${id}"><p>Настройки внешнего плеера ещё не подтверждены.</p><button>Повторить сверку с Kinescope</button></form>` : ""}<p>${publication.released === null ? "Ещё не опубликован" : "Опубликована версия " + publication.released} · черновик ${publication.version}</p>${publication.released === null ? "" : `<p><a href="/lessons/${id}">Открыть опубликованную редакцию</a></p>${composeLink(courses.length === 1 ? (courses[0]?.route.split("/")[2] ?? "") : "", row.title, "/lessons/" + id)}`}<p>Изменение открытости и редакции затронет программы: ${courses.map((c) => h(c.title)).join(", ") || "пока нет"}</p><form id="release-lesson" data-generation="${publication.generation}" data-material-id="${id}" data-version="${publication.version}">${publication.open ? "<p>Урок открыт гостям.</p>" : '<label><input type="checkbox" name="open">Открыть урок гостям во всех программах</label>'}<label><input type="checkbox" name="notifyReaders">Оповестить через Telegram тех, кому доступен материал</label><button class="primary">Опубликовать эту редакцию</button></form>${publication.open ? `<form id="close-lesson" data-material-id="${id}" data-version="${publication.released}" data-generation="${publication.generation}"><button>Закрыть опубликованный урок для гостей</button></form>` : ""}</section>` : ""}${variants.length ? `<section><h2>Конфликт замены видео</h2><p>Выбери запись для черновика. Публикация ждёт решения.</p>${variants.map((v) => `<button data-choice="${v.id}" data-material="${id}" data-block="${v.block}" data-version="${publication?.version ?? 0}">Выбрать ${h(v.filename)} (${v.id.slice(0, 8)})</button>`).join("")}</section>` : ""}${detached.map((r) => `<p>${h(r.filename)} <button data-material="${id}" data-delete-video="${r.id}">Удалить запись из Kinescope</button></p>`).join("")}<h2>Места использования</h2>${usages.map((u) => `<p><a href="${h(u.route)}">${h(u.title)}</a></p>`).join("") || "<p>Материал пока нигде не используется.</p>"}</aside></div>`,
      controls,
    ),
  );
}
