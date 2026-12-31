import type { ServerResponse } from "node:http";
import {
  clubComposition,
  libraryPath,
  memberPath,
  connectionList,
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
  <details><summary>Как связаны компоненты</summary><div class="cl-stack">${relations(b, b)}</div></details><a class="link" href="${url}">Открыть комплект →</a></article>`;
  });
  return `<form role="search" class="cl-search"><input type="search" name="q" aria-label="Поиск по библиотеке" placeholder="Комплект, компонент или задача" maxlength="160" value="${h(q)}"><button class="btn btn-pri sm">Найти</button></form>
 ${q ? '<a class="link" href="/club-library">Сбросить поиск</a>' : ""}
 <div class="cl-grid">${sets.join("") || "<p>Совпадений нет.</p>"}</div>`;
}
function choose(bundle: LibraryOverview, part?: string) {
  const primary = bundle.components.find((c) => c.id === part);
  const object = primary ?? bundle;
  const { selected } = clubComposition(bundle, {
    componentId: part,
    optional: part ? [] : bundle.optional,
  });
  const rows = bundle.components.filter((c) => selected.has(c.id));
  const path = home + "/set/" + bundle.id;
  return `${back}<div class="cl-heading"><h1>${h(object.title)}</h1><small>${primary ? `<a class="link" href="${path}">${h(bundle.title)} · ${bundle.version}</a> / Компонент` : "Комплект"} · ${object.version}</small></div><p>${h(object.purpose)}</p>
 <form id="cl-choice" class="cl-card" method="post" data-id="${bundle.id}" data-version="${bundle.version}" ${part ? `data-component-id="${part}"` : ""}>
 <div class="cl-row"><button type="submit" class="btn btn-acc">Скопировать для агента</button></div>
 <small>${primary ? "Поручение для этого компонента с обязательными зависимостями." : "Обсуди с агентом, какие части нужны."} Перед разовым получением сверь состав и код в браузере. Изменения в проекте согласуй отдельно.</small>
 <p role="status"></p><textarea hidden readonly data-copy rows="8" aria-label="Текст для копирования"></textarea>
 </form>
 <div data-included>${primary ? `<b>С зависимостями · ${rows.length}</b><ul>${rows.map((c) => `<li>${h(c.title)} · ${c.version}</li>`).join("")}</ul>` : relations(bundle, bundle)}</div>
 <div class="cl-stack" data-steps>${rows
   .map(
     (c) => `<article class="cl-card">
 <div class="cl-row"><h2>${h(c.title)}</h2><small class="mono">${c.version}</small></div>
 ${relations(bundle, c)}
 ${c.id !== part ? `<p>${h(c.purpose)}</p><a class="link" href="${path}/${c.id}">Открыть компонент</a>` : ""}
 ${Object.entries(modes)
   .map(
     ([key, title]) =>
       `<details><summary>${title}</summary><p class="cl-text">${h(c.instructions[key as keyof typeof modes])}</p></details>`,
   )
   .join("")}
 <details><summary>Критерии результата</summary>${c.examples.map((s) => `<p class="cl-text">${h(s)}</p>`).join("")}</details></article>`,
   )
   .join("")}</div>`;
}
function confirm(id: string, raw: unknown) {
  const { mode, bundle, status, sha256, expiresAt } = requestReply.parse(raw);

  return `${back}<h1>Разовое получение</h1>
 <section class="cl-card"><h2>${h(bundle.title)} · ${bundle.version}</h2>
 <p>Проверь состав и версии перед получением.</p>
 <ul>${bundle.components.map((c) => `<li>${h(c.title)} · ${c.version} <small>${c.id}</small></li>`).join("")}</ul>
 <small class="mono">${bundle.id} · SHA-256 · ${sha256}</small>
 <p>До <time datetime="${expiresAt}">${new Date(expiresAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК</time></p>
 <p>Агент сможет один раз получить эти файлы в новую папку. Это не разрешает запуск кода и изменения в проекте.</p>
 <form class="cl-stack" id="cl-confirm" method="post" data-request="${id}" data-hash="${sha256}" data-mode="${mode}" data-expires="${expiresAt}">
 <div class="cl-stack" data-pending ${status === "approved" ? "hidden" : ""}>
 <label>Код из клиента<input inputmode="numeric" autocomplete="off" required maxlength="6" pattern="[0-9]{6}" placeholder="6 цифр"></label>
 <small>Сверь адрес сайта и SHA-256 с выводом клиента. Если ты не запускал получение, откажи.</small>
 <div class="cl-row"><button class="btn btn-acc" value="approve">Разрешить один раз</button><button class="btn btn-sec" value="deny" formnovalidate>Отказать</button></div></div>
 <button class="link" value="cancel" formnovalidate>Отменить запрос</button></form>
 <p role="status">${status === "approved" ? "Получение разрешено. Отменить можно до выдачи файлов." : ""}</p></section>`;
}
function connections(raw: unknown) {
  const { active, connections } = connectionList.parse(raw);
  const rights =
    "Агент сможет искать решения, смотреть состав и сравнивать версии. Получение файлов согласуй отдельно. Весь комплект – только по явному выбору. Только чтение библиотеки клуба, до 8 часов. У агента нет прав автора. Клиент не отправляет проект и не сохраняет материалы.";
  const rows = connections
    .map(({ id, status, expiresAt }) => {
      const pairing = status === "new" || status === "pending";
      const until = new Date(expiresAt).toLocaleString("ru-RU", {
        timeZone: "Europe/Moscow",
      });
      return `<form class="cl-stack" method="post" data-mcp="${id}">
    <h2>${pairing ? "Запрос" : status === "active" ? "Подключено" : "Чтение разрешено"}</h2>
    <small>№ ${id.slice(-8)} · до ${until} МСК</small>
    ${
      pairing && active
        ? `
    <p>${status === "new" ? "В папке с проверенным клиентом выполни команду и оставь терминал открытым." : "Введи код из терминала на своём устройстве."}</p>
    ${status === "new" ? '<code class="mono" data-connect></code>' : ""}
    <label>Код с устройства<input autocomplete="off" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="6 цифр"></label>
    <small>Вводи только код своего запроса. Не передавай его другим людям и в чат.</small>`
        : ""
    }
    ${status === "approved" ? '<p>Дождись подтверждения в терминале и <a class="link" href="/club-library/mcp">обнови страницу</a>.</p>' : ""}
    <div class="cl-row">${pairing && active ? '<button value="approve" class="btn btn-acc">Разрешить чтение</button>' : ""}
    <button value="revoke" formnovalidate class="btn btn-sec">${pairing ? "Отменить запрос" : "Отозвать доступ"}</button></div>
    <p role="status"></p></form>`;
    })
    .join("");
  return `${back}<h1>Подключение MCP</h1>
 <p>${active ? rights : "Членство в клубе не действует. Ты можешь отозвать прежние подключения."}</p>
 ${rows || "<p>Нет активных подключений.</p>"}
 ${
   active
     ? `<form class="cl-stack" method="post" data-mcp="">
 <h2>Новое подключение</h2>
 <p>Понадобятся Node.js 22 или новее и macOS или Linux. Скачай <a class="link" download href="/club-mcp.mjs">клиент</a> в отдельную папку. Сверь результат команды <code class="mono">shasum -a 256 club-mcp.mjs</code> с <a class="link" href="/club-mcp.mjs.sha256" target="_blank" rel="noopener">SHA-256</a>. Если значения отличаются, остановись.</p>
 <div class="cl-row"><button class="btn btn-pri" value="create">Создать запрос</button></div><p role="status"></p></form>`
     : ""
 }
 <h2>Как пользоваться</h2>
 <p>После подтверждения добавь сервер MCP с транспортом stdio. Команда – <code>node</code>. Аргументы по порядку – полный путь к <code>club-mcp.mjs</code>, <code>serve</code> и <code class="mono" data-platform></code>. Ключи и пароли не нужны.</p>
 <p>Для отключения на устройстве выполни в папке клиента <code class="mono" data-disconnect></code>. Если устройство недоступно, отзови доступ здесь. Разовое получение работает без MCP.</p>`;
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
  const mcp = path === home + "/mcp";
  const response = mcp
    ? await request(memberPath + "/manage", JSON.stringify({ action: "list" }))
    : ticket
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
  if (mcp) {
    show(connections(data), "Подключение MCP");
    return;
  }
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
        '<a href="/club-library/mcp" class="link">Подключение MCP</a>' +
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
