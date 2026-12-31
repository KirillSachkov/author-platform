import { diagram, actions } from "./resource-overview.js";
import { catalogueQuery } from "./resource-links.js";
import type { ServerResponse } from "node:http";
import {
  resourceFeed,
  agentText,
  type PublishedResource,
} from "../../packages/contracts/resources.js";
import { cabinetPage, type Reader } from "./cabinet-shell.js";
import { readPlacement } from "./resource-placement.js";
import { withoutPersonalLinks } from "./delivery-text.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { bookmark } from "./resource-tile.js";

export function heading(
  title: string,
  back: string,
  saved?: boolean,
  note = "",
) {
  const context = withoutPersonalLinks(note).trim();
  return `<div class="hero object-heading"><a data-back data-return href="${h(back)}" aria-label="Назад ${back.includes("/lessons/") ? "к материалу" : back.startsWith("/club-library/collection/") ? "к подборке" : "к ресурсам"}">${icon("arrow", 20)}</a><h1 class="h1">${h(title)}</h1>${bookmark(title, saved)}
  <div class="rs-more"><button type="button" class="iconbtn" aria-label="Ещё действия" aria-expanded="false" aria-controls="rs-options"><span aria-hidden="true">···</span></button>
  <div id="rs-options" hidden><button type="button" aria-haspopup="dialog">${icon("file", 18)}Текст для агента</button></div></div></div>
  ${back.includes("/lessons/") ? `<p class="rs-context" data-context ${context ? "" : "hidden"}>${h(context)}</p>` : ""}`;
}

export function previewDialog(text?: string) {
  return `<dialog class="rs-preview" aria-labelledby="preview-title">
 <header><h2 id="preview-title">Текст для агента</h2><form method="dialog"><button class="iconbtn" autofocus aria-label="Закрыть">${icon("cross", 20)}</button></form></header>
 ${text === undefined ? "<p>Срок действия и команда с идентификатором появятся при копировании. Просмотр не создаёт запрос.</p>" : ""}
 <div class="rs-text" tabindex="0" data-agent>${h(text ?? "")}</div></dialog>`;
}

function ordinary(
  r: PublishedResource & { saved?: boolean },
  back: string,
  note: string,
) {
  const tip = r.tip && withoutPersonalLinks(r.tip).trim();
  const instruction =
    r.instruction && withoutPersonalLinks(r.instruction).trim();
  const example = r.example && withoutPersonalLinks(r.example);
  return `<article class="page rs-detail" data-resource="${r.id}">
  ${heading(r.title, back, r.saved, note)}

  <div class="rs-facts"><span>${r.type}</span>${r.topics.map((t) => `<span>${h(t)}</span>`).join("")}</div>
  <p class="rs-lead">${h(withoutPersonalLinks(r.description))}</p>
  <div class="rs-toolbar"><button class="btn btn-acc" data-rs="copy">${icon("clip", 17)}Скопировать для агента</button>
  <div class="rs-download"><button class="btn btn-line" data-rs="export">Скачать всё</button><small>Текст ресурса · TXT</small></div></div>
  <p class="rs-hint">Вставь поручение в чат с агентом. Чтение и изменения проекта согласуй отдельно.</p>
  <p role="status"></p>
  <section class="rs-readme"><h2>Описание</h2>
  ${r.overview && r.overview.summary !== r.description ? `<p>${h(r.overview.summary)}</p>` : ""}
  ${diagram(r.overview?.diagram ?? { kind: "hub", nodes: [r.type, r.topics[0]!, r.url ? new URL(r.url).hostname : "Готовый пример"], caption: "Тема, формат и источник" })}
  ${actions(r.overview, r)}</section>
  ${tip ? `<aside><b>Совет Кирилла</b><p>${h(tip)}</p></aside>` : ""}
  ${instruction ? `<p>${h(instruction)}</p>` : ""}
  ${example?.trim() ? `<section><h2>Готовый пример</h2><div class="rs-text mono" tabindex="0" data-example>${h(example)}</div><button class="link" data-rs="example">Скопировать пример</button></section>` : ""}
  ${previewDialog(agentText(r, note))}
  </article>`;
}

export async function serveResource(
  res: ServerResponse,
  url: URL,
  id: string,
  cabinet: Reader | null,
  request: (path: string) => Promise<Response>,
) {
  const params = url.searchParams;
  let resource: (PublishedResource & { saved?: boolean }) | undefined;
  let back = "/courses/resources" + catalogueQuery(params),
    note = "";
  if (["lesson", "block", "course", "received"].some((k) => params.has(k))) {
    const placement = await readPlacement(params, request);
    if (placement && "resource" in placement && placement.resource.id === id) {
      resource = placement.resource;
      back = placement.back;
      note = placement.note;
    }
  } else {
    if (!cabinet) {
      res
        .writeHead(303, {
          Location: "/account?returnTo=" + encodeURIComponent(url.pathname),
        })
        .end();
      return;
    }
    const response = await request("/api/v1/courses/resources");
    if (response.ok)
      resource = resourceFeed
        .parse(await response.json())
        .resources.find((r) => r.id === id);
    else if (response.status >= 500) throw new Error("Resources unavailable");
  }
  if (!resource) res.statusCode = 404;
  res.end(
    cabinetPage({
      title: resource?.title ?? "Ресурс недоступен",
      cabinet,
      section: "resources",
      scripts: ["/resources.js"],
      body: resource
        ? ordinary(resource, back, note)
        : '<div class="page"><h1 class="h1">Ресурс недоступен</h1></div>',
    }),
  );
}
