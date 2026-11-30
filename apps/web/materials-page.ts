import { composeLink } from "./announcements-page.js";
import { lessonInfo } from "../../packages/contracts/programmes.js";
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
function page(title: string, body: string) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)}</title><style>*{box-sizing:border-box}[hidden]{display:none!important}body{font:17px/1.5 system-ui;color:#263331;background:#fafaf7;max-width:48rem;margin:auto;padding:1rem;overflow-wrap:anywhere}article,form,section{margin:1.25rem 0}article{border-top:1px solid #bbc7be;padding-top:1rem}label{display:block;margin:.65rem 0}input,textarea,select,button{font:inherit;max-width:100%;padding:.5rem}textarea,input[type=text]{width:100%}img{max-width:100%;height:auto}pre{white-space:pre-wrap}button{cursor:pointer}a{color:#145f51}</style><main><nav><a href="/author">Раздел автора</a> · <a href="${home}">Материалы</a> · <a href="/courses">Программы</a></nav><h1>${h(title)}</h1>${body}<p role="status" aria-live="polite"></p></main><script type="module" src="/materials.js"></script><script type="module" src="/programmes.js"></script><script type="module" src="/video-client.js"></script></html>`;
}
export function view(
  body: BlockBody,
  material: string,
  assetBase = materialPath,
  lessonBase = home,
) {
  const text = h(body.text);
  switch (body.kind) {
    case "text":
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
      return `<a href="${lessonBase}/${body.target}">${text}</a>`;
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
${h(body?.text ?? "")}</textarea></label><label data-kind="text">Начертание <select name="style">${options({ paragraph: "Абзац", heading: "Заголовок", quote: "Цитата" }, body?.kind === "text" ? body.style : "paragraph")}</select></label><label data-kind="image">Файл PNG, JPEG или WebP до 2 МБ <input type="file" name="file" accept="image/png,image/jpeg,image/webp"></label><label data-kind="file">Вложение до 2 МБ <input type="file" name="attachment"></label><label data-kind="interactive">Ответ<textarea name="answer">${body?.kind === "interactive" ? h(body.answer) : ""}</textarea></label><label data-kind="reference">ID материала <input name="target" value="${body?.kind === "reference" ? body.target : ""}"></label><button>Сохранить блок</button></form></details>`;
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
  navigation = "",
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
    "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self' https://*.kinescope.io; form-action 'self'; base-uri 'none'; frame-src https://kinescope.io https://*.kinescope.io; frame-ancestors 'none'",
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
    res.end(page(title, '<a href="/account">Личный кабинет</a>'));
    return;
  }
  if (!id) {
    const rows = matches.parse(await reply.json()).matches;
    res.end(
      page(
        "Материалы",
        `<form method="get"><label>Поиск по материалам <input type="text" name="q" maxlength="200" value="${h(query)}"></label><button>Найти</button></form>${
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
        }<form data-create><label>Название нового материала <input type="text" required maxlength="200" name="title"></label><button>Создать черновик</button></form>`,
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
  res.end(
    page(
      row.title,
      `<p>Черновик · <small>ID ${row.id}</small></p>${row.blocks.map((b, index) => `<article id="${b.id}">${view(b.body, id)}${b.body.kind === "video" ? videoForm(id, b.id, b.version) : ""}${b.alternatives.length ? `<section><h3>Конфликт версий</h3><p>Сохранённые варианты. Внеси выбранный вариант в редактор блока.</p>${b.alternatives.map((alt) => view(alt, id) + editor(id, { ...b, body: alt })).join("")}</section>` : ""}${editor(id, b)}${moveControls(row, index, b.id)}</article>`).join("") || "<p>В черновике пока нет блоков.</p>"}${editor(id)}${publication ? `<section><h2>Публикация урока</h2>${publication.privacyPending ? `<form id="sync-video-privacy" data-material-id="${id}"><p>Настройки внешнего плеера ещё не подтверждены.</p><button>Повторить сверку с Kinescope</button></form>` : ""}<p>${publication.released === null ? "Ещё не опубликован" : "Опубликована версия " + publication.released} · черновик ${publication.version}</p>${publication.released === null ? "" : `<p><a href="/lessons/${id}">Открыть опубликованную редакцию</a></p>${composeLink(courses.length === 1 ? (courses[0]!.route.split("/")[2] ?? "") : "", row.title, "/lessons/" + id)}`}<p>Изменение открытости и редакции затронет программы: ${courses.map((c) => h(c.title)).join(", ") || "пока нет"}</p><form id="release-lesson" data-generation="${publication.generation}" data-material-id="${id}" data-version="${publication.version}">${publication.open ? "<p>Урок открыт гостям.</p>" : '<label><input type="checkbox" name="open">Открыть урок гостям во всех программах</label>'}<label><input type="checkbox" name="notifyReaders">Оповестить через Telegram тех, кому доступен материал</label><button>Опубликовать эту редакцию</button></form>${publication.open ? `<form id="close-lesson" data-material-id="${id}" data-version="${publication.released}" data-generation="${publication.generation}"><button>Закрыть опубликованный урок для гостей</button></form>` : ""}</section>` : ""}${variants.length ? `<section><h2>Конфликт замены видео</h2><p>Выбери запись для черновика. Публикация ждёт решения.</p>${variants.map((v) => `<button data-choice="${v.id}" data-material="${id}" data-block="${v.block}" data-version="${publication?.version ?? 0}">Выбрать ${h(v.filename)} (${v.id.slice(0, 8)})</button>`).join("")}</section>` : ""}${detached.map((r) => `<p>${h(r.filename)} <button data-material="${id}" data-delete-video="${r.id}">Удалить запись из Kinescope</button></p>`).join("")}<h2>Места использования</h2>${usages.map((u) => `<p><a href="${h(u.route)}">${h(u.title)}</a></p>`).join("") || "<p>Материал пока нигде не используется.</p>"}${navigation}`,
    ),
  );
}
