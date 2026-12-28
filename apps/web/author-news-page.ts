import {
  backBar,
  chevron,
  editPage,
  field,
  growing,
  inlineAuthorModes,
  option,
  segment,
  select,
  toggle,
} from "./author-page.js";
import type { TargetCard } from "../../packages/contracts/club-guides.js";
import { newsKind, newsRoute, type newsList } from "./announcements-page.js";
import { artwork, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

// `[data-news-preview]` is redrawn by the form as the author types.
function card(title: string, link: string | null, href: string | null) {
  const { cls, art, kicker } = newsKind({ link });
  const tag = href ? "a" : "div";
  return `<${tag} class="ncard ${cls}"${href ? ` href="${href}"` : " data-news-preview"}>${artwork("anDart-" + art)}<span class="mono">${kicker}</span><span class="nct">${h(title)}</span></${tag}>`;
}
export function composeNews(
  courses: { id: string; title: string }[],
  params: URLSearchParams,
  published: ReturnType<typeof newsList>,
  targets: TargetCard[],
) {
  const courseId = params.get("course");
  const title = params.get("title") ?? "";
  const link = params.get("link") ?? "";
  const known = new Map([
    ["", "Ничего"],
    ["/courses/live", "Эфиры"],
    ...targets
      .filter((t) => !t.route.includes("?"))
      .map((t): [string, string] => [t.route, t.title]),
  ]);
  const opens =
    [...known]
      .map(([route, name]) => option(route, name, route === link))
      .join("") + option("other", "Другая ссылка", !known.has(link));
  const chosen = courses.some((c) => c.id === courseId);
  // Unpinned ones stay below, so one of them can return to Home.
  const board = published
    .toSorted((a, b) => Number(b.pinned) - Number(a.pinned))
    .map(
      (n) =>
        `<div class="ncell${n.pinned ? "" : " off"}">${card(n.title, n.link, `${newsRoute}/${n.id}`)}<button type="button" class="btn sm sec" data-edit-action data-pin-news="${n.id}" data-pinned="${!n.pinned}" aria-label="${n.pinned ? "Открепить" : "Закрепить"}: ${h(n.title)}">${n.pinned ? "Открепить" : "Закрепить"}</button></div>`,
    )
    .join("");
  const kinds = [
    "/club/collections",
    "",
    "/courses/live",
    "/courses/id/lessons/id",
    "/courses/id",
  ]
    .map((path) => {
      const { cls, art, kicker } = newsKind({ link: path });
      return `<template data-news-kind="${cls}" data-kicker="${kicker}" data-link="${path}">${artwork("anDart-" + art)}</template>`;
    })
    .join("");
  const form = `<form class="card" style="display: flex; flex-direction: column; gap: 14px" id="announcement" data-edit-panel><h2 class="sr">Закрепить на главной</h2><div style="max-width: 240px">${card(title, link || null, null)}</div>${field("Заголовок", `<input class="inp" required maxlength="200" name="title" value="${h(title)}">`)}${field("Текст", growing('required name="text" maxlength="1500"'))}${field("Открывает", `<span class="inp">${workIcon("stack", 18)}<select data-news-target>${opens}</select>${chevron}</span>`)}<input class="inp" name="link" maxlength="2048" placeholder="https://" aria-label="Другая ссылка" value="${h(link)}"${known.has(link) ? " hidden" : ""}><div class="aud">${segment(
    "audience",
    "Кому",
    [
      ["club", "Клуб"],
      ["course", "Курс"],
    ],
    chosen ? "course" : "",
  )}<div class="audc">${select("course", courses.map((c) => option(c.id, c.title, c.id === courseId)).join(""), 'aria-label="Курс"')}</div></div>${toggle("publish", "Закрепить на главной", { checked: true })}${toggle("notify", "Отправить в Telegram")}<section data-news-review hidden class="card" aria-live="polite">
<h3 class="h3">Перед отправкой</h3>
<p data-news-exact style="white-space:pre-wrap;overflow-wrap:anywhere"></p>
<label class="fine"><input type="checkbox" data-news-consent> Подтверждаю текст, назначение и получателей. Отправить сразу.</label>
</section>
<button type="submit" class="btn acc" data-news-submit>Закрепить</button></form>`;
  return editPage({
    title: "Закреплённое",
    active: "lives",
    body: `${backBar("Система", "/author/settings", inlineAuthorModes())}<div class="pg"><h1 class="h1">Закреплённое</h1><div class="two" style="margin-top: 18px"><div><div class="g3" style="grid-template-columns: repeat(2, minmax(0, 1fr))">${board}<button type="button" class="nadd" data-new-news aria-label="Закрепить на главной">${workIcon("plus", 30)}</button></div></div><div class="aside">${form}<section class="card" data-preview-panel hidden><div data-announcement-card></div><p style="white-space: pre-wrap" data-announcement-text></p></section></div></div>${kinds}</div>`,
    scripts: ["/programmes.js"],
  });
}
