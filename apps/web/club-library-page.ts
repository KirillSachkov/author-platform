import type { ServerResponse } from "node:http";
import {
  libraryPath,
  libraryOverview,
  requestReply,
  type LibraryOverview,
} from "../../packages/contracts/club-library.js";
import { cabinetPage, hero, type Reader } from "./cabinet-shell.js";
import { clubRoute } from "./entry-route.js";
import { escapeHtml as h } from "./html.js";
import { modes, relations, libraryFailure } from "./club-library-view.js";

const home = "/club-library";
const back = '<a class="link" href="/club-library">← Библиотека клуба</a>';

function directory(rows: LibraryOverview[], q: string) {
  if (!rows.length) return "<p>Здесь появятся комплекты клуба.</p>";
  const words = q.toLowerCase().split(/\s+/);
  const sets = rows.flatMap((b) => {
    const description = [b.title, b.purpose, b.id, b.version]
      .join(" ")
      .toLowerCase();
    const matches = (s: string) => words.every((w) => s.includes(w));
    const components = matches(description)
      ? b.components
      : b.components.filter((c) =>
          matches(
            [
              description,
              c.title,
              c.id,
              c.purpose,
              c.version,
              ...Object.values(c.instructions),
              ...c.examples,
            ]
              .join(" ")
              .toLowerCase(),
          ),
        );
    if (!components.length) return [];
    const url = home + "/set/" + b.id;
    return `<article class="cl-card"><div class="cl-row"><h2><a href="${url}">${h(b.title)}</a></h2><small class="mono">${b.version}</small></div>
  <p>${h(b.purpose)}</p>
  <div class="cl-row">${components.map((c) => `<a class="cl-chip" href="${url}/${c.id}" title="${h(c.purpose)}">${h(c.title)} · ${c.version}</a>`).join("")}</div>
  <details><summary>Как связаны компоненты</summary><div class="cl-stack">${relations(b, b)}</div></details><a class="link" href="${url}">Выбрать комплект →</a></article>`;
  });
  return `<form role="search" class="cl-search"><input type="search" name="q" aria-label="Поиск по библиотеке" placeholder="Комплект, компонент или задача" maxlength="160" value="${h(q)}"><button class="btn btn-pri sm">Найти</button></form>
 ${q ? '<a class="link" href="/club-library">Сбросить поиск</a>' : ""}
 <div class="cl-grid">${sets.join("") || "<p>Совпадений нет.</p>"}</div>`;
}
function choose(bundle: LibraryOverview, part?: string) {
  return `${back}<div class="cl-heading"><h1>${h(bundle.title)}</h1><small>Комплект · ${bundle.version}</small></div><p>${h(bundle.purpose)}</p>
 <form id="cl-choice" class="cl-card" method="post">
 <textarea hidden readonly data-bundle>${h(JSON.stringify(bundle))}</textarea>
 <div class="cl-grid"><label>Что взять<select name="part"><option value="">Весь комплект</option>${bundle.components.map((c) => `<option value="${c.id}" ${c.id === part ? "selected" : ""}>${h(c.title)} · ${c.version}</option>`).join("")}</select></label>
 <label>Задача<select name="mode">${Object.entries(modes)
   .map(([v, label]) => `<option value="${v}">${label}</option>`)
   .join("")}</select></label></div>
 <details data-options><summary>Дополнения</summary><div data-extras class="cl-row"></div></details>
 <div data-included></div>
 <div class="cl-row"><button type="submit" class="btn btn-acc">Скопировать поручение</button><button type="button" class="btn btn-sec" data-instructions>Скопировать все инструкции</button></div>
 <small>Передай поручение своему агенту. Он покажет адрес и код. Проверь их в браузере перед разовым получением. Применение в проекте потребует отдельного решения.</small>
 <p role="status"></p><textarea hidden readonly data-copy rows="8" aria-label="Текст для копирования"></textarea>
 </form><div class="cl-stack" data-steps></div>`;
}
function confirm(id: string, raw: unknown) {
  const { mode, choice, bundle, status, sha256, expiresAt } =
    requestReply.parse(raw);
  const part = bundle.components.find((c) => c.id === choice.componentId);
  return `${back}<h1>Разовое получение</h1>
 <section class="cl-card"><h2>${h(bundle.title)} · ${bundle.version}</h2>
 <p>${modes[mode]} · ${part ? h(part.title) : "Комплект"}</p>
 <ul>${bundle.components.map((c) => `<li>${h(c.title)} · ${c.version} <small>${c.id}</small></li>`).join("")}</ul>
 <small class="mono">${bundle.id} · SHA-256 · ${sha256}</small>
 <p>До <time datetime="${expiresAt}">${new Date(expiresAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК</time></p>
 <p>Агент сможет один раз получить эти файлы в новую папку. Это не разрешает запуск кода и изменения в проекте.</p>
 <form class="cl-stack" id="cl-confirm" method="post" data-request="${id}" data-hash="${sha256}" data-mode="${mode}" data-expires="${expiresAt}">
 <div class="cl-stack" data-pending ${status === "approved" ? "hidden" : ""}>
 <label>Код из клиента<input inputmode="numeric" autocomplete="off" required maxlength="6" pattern="[0-9]{6}" placeholder="6 цифр"></label>
 <small>Сверь адрес сайта, состав и версии со своим поручением. Если ты не запускал получение, откажи.</small>
 <div class="cl-row"><button class="btn btn-acc" value="approve">Разрешить один раз</button><button class="btn btn-sec" value="deny" formnovalidate>Отказать</button></div></div>
 <button class="link" value="cancel" formnovalidate>Отменить запрос</button></form>
 <p role="status">${status === "approved" ? "Получение разрешено. Отменить можно до выдачи файлов." : ""}</p></section>`;
}
export async function serveLibrary(
  res: ServerResponse,
  url: URL,
  cabinet: Reader | null,
  request: (path: string, body?: string) => Promise<Response>,
) {
  const path = url.pathname;
  res.setHeader("Referrer-Policy", "no-referrer");
  if (!clubRoute.test(path)) {
    res.writeHead(404).end();
    return;
  }
  if (!cabinet) {
    res
      .writeHead(303, {
        Location: "/account?returnTo=" + encodeURIComponent(path),
      })
      .end();
    return;
  }
  const [, , , id, part] = path.split("/");
  const ticket = path.startsWith(home + "/confirm/") && id;
  const response = ticket
    ? await request(
        libraryPath + "/request",
        JSON.stringify({ action: "inspect", id: ticket }),
      )
    : await request(libraryPath);
  const title = "Библиотека клуба";
  const show = (body: string, name = title, status = 200) => {
    res.statusCode = status;
    res.end(
      cabinetPage({
        title: name,
        cabinet,
        section: "resources",
        scripts: ["/club-library.js"],
        menu: response.ok
          ? [
              {
                label: "Все ресурсы",
                route: "/courses/resources",
                icon: "template",
              },
              {
                label: "Закладки",
                route: "/courses/resources?filter=saved",
                icon: "mark",
              },
              { label: title, route: home, icon: "book", on: true },
            ]
          : [],
        body: `<div class="page cl-page cl-stack">${body}</div>`,
      }),
    );
  };
  if (!response.ok) {
    const msg = libraryFailure(response.status);
    show(
      `<h1>${ticket ? "Разовое получение" : title}</h1><p>${msg}</p>${response.status === 403 ? '<a class="link" href="/club">Подписка</a>' : back}`,
      title,
      response.status,
    );
    return;
  }
  const data: unknown = await response.json();
  if (ticket) {
    show(confirm(ticket, data), "Разовое получение");
    return;
  }
  const bundles = libraryOverview
    .array()
    .parse((data as { bundles: unknown }).bundles);
  if (!id) {
    show(
      hero(title, cabinet, "navigation") +
        directory(
          bundles,
          (url.searchParams.get("q") ?? "").slice(0, 160).trim(),
        ),
    );
    return;
  }
  const bundle = bundles.find((b) => b.id === id);
  if (!bundle || (part && !bundle.components.some((c) => c.id === part))) {
    show(back + "<h1>Компонент недоступен</h1>", title, 404);
    return;
  }
  show(choose(bundle, part), bundle.title);
}
