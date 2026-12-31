import { resourceTile, resourceKind } from "./resource-tile.js";
import { actions, diagram } from "./resource-overview.js";
import { withoutPersonalLinks } from "./delivery-text.js";
import { heading, previewDialog } from "./resource-detail.js";
import { fileBrowser, fileCount } from "./resource-files.js";
import { catalogueQuery } from "./resource-links.js";
import { readPlacement } from "./resource-placement.js";
import { catalogueSearch, resourcesPage } from "./resources-page.js";
import { icon } from "./graphics.js";
import type { ServerResponse } from "node:http";
import {
  requiredParts,
  libraryFiles,
  libraryCatalogue,
  type LibraryTarget,
  libraryPath,
  memberPath,
  connectionList,
  requestReply,
} from "../../packages/contracts/club-library.js";
import { cabinetPage, type Reader } from "./cabinet-shell.js";
import { clubRoute } from "./entry-route.js";
import { escapeHtml as h } from "./html.js";
import { introPart, libraryFailure } from "./club-library-view.js";

const home = "/club-library";
const back = '<a class="link" href="/club-library">← Библиотека клуба</a>';

function choose(
  listing: ReturnType<typeof libraryFiles.parse>,
  target: LibraryTarget,
  saved: boolean | undefined,
  returnTo: string,
  note: string,
  outline: ReturnType<typeof libraryCatalogue.parse>["bundles"][number],
  parent?: { id: string; selected: Set<string> },
) {
  const { bundle, files } = listing;
  const part = "componentId" in target ? target.componentId : undefined;
  const primary = bundle.components.find((c) => c.id === part);
  const collection =
    "collectionId" in target
      ? bundle.collections?.find((c) => c.id === target.collectionId)
      : undefined;
  const display = primary ?? (collection ? undefined : introPart(bundle));
  const object = primary ?? collection ?? bundle;
  const path = home + "/set/" + bundle.id;
  const download = collection ? "Подборка" : primary ? "Ресурс" : "Весь набор";
  const guide = outline.components.find(
    (c) => c.id === outline.guideComponentId,
  );
  const cardParams = new URLSearchParams(
    returnTo.includes("/lessons/") ? "" : returnTo.split("?")[1],
  );
  const filters = catalogueQuery(cardParams);
  if (parent) {
    cardParams.set("fromCollection", parent.id);
    cardParams.set("edition", bundle.version);
  }
  const context = cardParams.size ? "?" + cardParams.toString() : "";
  const componentLink = (id: string) =>
    path + "/" + id + (parent?.selected.has(id) ? context : filters);
  const links = (ids: string[]) =>
    ids
      .map(
        (id) =>
          `<a class="link" href="${h(componentLink(id))}">${h(outline.components.find((c) => c.id === id)!.title)}</a>`,
      )
      .join(", ");
  const roots = collection?.components ?? (part ? [part] : bundle.required);
  function group(title: string, ids: string[]) {
    const rows = bundle.components
      .filter((c) => ids.includes(c.id))
      .map(
        (c) => `<li>
    <a href="${h(componentLink(c.id))}"><span>${h(c.title)} <small>${c.version}</small></span>${c.id === guide?.id ? "<small>Документация</small>" : ""}</a>
    <p>${h(c.purpose)}</p>
    ${c.required.length ? `<p>Обязательные зависимости – ${links(c.required)}</p>` : ""}</li>`,
      );
    return rows.length
      ? `<h3>${title}</h3><ul class="rs-parts">${rows.join("")}</ul>`
      : "";
  }
  const cards = collection?.components.flatMap((id) => {
    const c = bundle.components.find((item) => item.id === id);
    if (!c || c.id === guide?.id) return [];
    return [
      resourceTile(
        {
          id: bundle.id,
          title: c.title,
          description: c.purpose,
          type: "Компонент",
          tags: c.tags,
        },
        componentLink(id),
      ),
    ];
  });
  const skills = files.flatMap((f) =>
    f.skill
      ? [
          `<li><strong>${h(f.skill.name)}</strong><p>${h(f.skill.description)}</p><small>${h(f.path)}</small></li>`,
        ]
      : [],
  );
  const extra = part
    ? (outline.components.find((c) => c.id === part)?.optional ?? []).filter(
        (id) => !bundle.components.some((c) => c.id === id),
      )
    : [];
  const dependencies = bundle.required.filter((id) => !roots.includes(id));
  const overview = display?.overview;
  const external = actions(overview);
  const scope = collection
    ? "В подборку входят только перечисленные ресурсы и их обязательные зависимости."
    : primary
      ? dependencies.length
        ? "Вместе с ресурсом ты получишь все обязательные зависимости."
        : "Ресурс можно получить отдельно, без других компонентов набора."
      : "С агентом можно выбрать часть набора. Кнопка «Скачать всё» сохраняет полный набор.";
  const illustration = overview?.diagram ?? {
    kind: "hub" as const,
    nodes: [
      object.title,
      collection
        ? "Ресурсы · " + roots.length
        : primary
          ? "Зависимости · " + dependencies.length
          : "Основа · " + bundle.required.length,
      collection
        ? "Зависимости · " + dependencies.length
        : primary
          ? fileCount(files.length)
          : "Дополнения · " + bundle.optional.length,
    ] as [string, string, string],
    caption: collection
      ? "Связи подборки"
      : primary
        ? "Связи ресурса"
        : "Устройство набора",
  };
  return `<article class="page rs-detail" data-resource="${bundle.id}" data-target="${h(JSON.stringify(target))}">
  ${heading(object.title, returnTo, saved, note)}
  <div class="rs-facts"><span>${collection ? "Подборка" : primary ? resourceKind(primary.tags, "Компонент") : "Набор"} · ${primary?.version ?? bundle.version} · ${fileCount(files.length)}</span>
  <a href="#composition" class="link">Полный состав (${bundle.components.length})</a>${primary || collection ? `<span><a href="${h(path + context)}">Набор «${h(bundle.title)}» · ${bundle.version}</a></span>` : ""}</div>
  <p class="rs-lead">${h(withoutPersonalLinks(object.purpose))}</p>
  <div class="rs-toolbar"><form id="cl-choice" method="post">
  <button type="submit" class="btn btn-acc">${icon("clip", 17)}Скопировать для агента</button>
  </form><div class="rs-download"><button class="btn btn-line" data-rs="archive">Скачать всё</button><small>${download} · ZIP</small></div></div>
  <p class="rs-hint">Вставь поручение в чат с агентом. Для получения файлов подтверди код и состав в кабинете. Изменения в проекте согласуй отдельно.</p>
  <p role="status"></p><textarea hidden readonly data-copy rows="8" aria-label="Текст для копирования"></textarea>
  ${fileBrowser(files)}
  <section class="rs-readme"><h2>Описание</h2>
  ${overview && overview.summary !== object.purpose ? `<p>${h(withoutPersonalLinks(overview.summary))}</p>` : ""}
  ${diagram(illustration)}
  <p>${scope} Агент сохранит файлы и инструкции в новой папке. Установку и запуск согласуй с ним, если они понадобятся.</p>
  ${guide && guide.id !== part ? `<a class="link rs-guide" href="${h(componentLink(guide.id))}">Памятка комплекта – ${h(guide.title)}</a>` : ""}
  ${external ? `<div><p>Внешние источники открываются отдельно. Их содержимое не входит в архив.</p>${external}</div>` : ""}</section>
  <section data-included><h2 tabindex="-1" id="composition">Полный состав (${bundle.components.length})</h2>
  ${collection ? (cards?.length ? `<div class="rs-grid" aria-label="Ресурсы подборки">${cards.join("")}</div>` : "") : group(primary ? "Ресурс" : "Основа", roots)}
  ${collection && guide && roots.includes(guide.id) ? group("Документация", [guide.id]) : ""}
  ${group("Обязательные зависимости", dependencies)}
  ${group("Дополнения", bundle.optional)}
  ${extra.length ? `<h3>Дополнения вне выдачи</h3><p>${links(extra)}</p>` : ""}
  ${skills.length ? `<h3>Скиллы (${skills.length})</h3><ul class="rs-parts">${skills.join("")}</ul>` : ""}
  </section>
  ${previewDialog()}
  </article>`;
}
function confirm(id: string, raw: unknown) {
  const { mode, bundle, status, sha256, expiresAt, choice } =
    requestReply.parse(raw);
  const collection =
    "collectionId" in choice
      ? bundle.collections?.find((c) => c.id === choice.collectionId)
      : undefined;

  return `${back}<h1>Разовое получение</h1>
 <section class="cl-card"><h2>${h(bundle.title)} · ${bundle.version}</h2>
 ${collection ? `<p>Подборка «${h(collection.title)}» · ${collection.id}</p>` : ""}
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
  const [, , kind, id, leaf, collectionId] = path.split("/");
  const part = kind === "set" ? leaf : undefined;
  const ticket = path.startsWith(home + "/confirm/") && id;
  const mcp = path === home + "/mcp";
  const response = mcp
    ? await request(memberPath + "/manage", JSON.stringify({ action: "list" }))
    : ticket
      ? await request(
          libraryPath + "/request",
          JSON.stringify({ action: "inspect", id: ticket }),
        )
      : await request(
          libraryPath + "/catalogue",
          !id ? catalogueSearch(url.searchParams) : undefined,
        );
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
  const { bundles, bookmarks } = libraryCatalogue.parse(data);
  if (!id) {
    const ordinary = await request("/api/v1/courses/resources");
    if (!ordinary.ok) throw new Error("Resources unavailable");
    res.end(
      resourcesPage(cabinet, url.searchParams, await ordinary.json(), data),
    );
    return;
  }
  const bundle = bundles.find((b) => b.id === id);
  const component = bundle?.components.find((c) => c.id === part);
  const missing = () => show(back + "<h1>Ресурс недоступен</h1>", title, 404);
  const collection = bundle?.collections?.find((c) => c.id === collectionId);
  if (
    !bundle ||
    (part && !component) ||
    (collectionId && (!collection || bundle.version !== leaf))
  )
    return missing();
  const params = url.searchParams;
  let returnTo = "/courses/resources" + catalogueQuery(params),
    note = "";
  const origin =
    collection ??
    bundle.collections?.find((c) => c.id === params.get("fromCollection"));
  // Navigation context never changes the target sent to /files or /select.
  let parent;
  if (origin && (collection || params.get("edition") === bundle.version)) {
    const { selected } = requiredParts(bundle, origin.components);
    if (!part || selected.has(part)) parent = { id: origin.id, selected };
  }
  if (parent && !collection) {
    returnTo =
      home +
      "/collection/" +
      id +
      "/" +
      bundle.version +
      "/" +
      parent.id +
      catalogueQuery(params);
  }
  if (["lesson", "block", "course", "received"].some((k) => params.has(k))) {
    const ref = await readPlacement(params, request);
    if (
      collectionId ||
      !ref ||
      !("component" in ref) ||
      ref.component.bundleId !== bundle.id ||
      ref.component.componentId !== part ||
      ref.component.bundleVersion !== bundle.version ||
      params.has("received")
    )
      return missing();
    parent = undefined;
    returnTo = ref.back;
    note = ref.note;
  }
  const target: LibraryTarget = collectionId
    ? { id, version: bundle.version, collectionId }
    : part
      ? { id, version: bundle.version, componentId: part }
      : { id, version: bundle.version, whole: true };
  const contents = await request(
    libraryPath + "/files",
    JSON.stringify(target),
  );
  if (!contents.ok)
    return show(
      back +
        `<h1>Ресурс недоступен</h1><p>${libraryFailure(contents.status)}</p>`,
      title,
      contents.status,
    );
  const listing = libraryFiles.parse(await contents.json());
  const saved = collection
    ? undefined
    : bookmarks.some(
        (m) =>
          m.id === id && ("componentId" in m ? m.componentId === part : !part),
      );
  res.end(
    cabinetPage({
      title: component?.title ?? collection?.title ?? bundle.title,
      cabinet,
      section: "resources",
      scripts: ["/club-library.js", "/resources.js"],
      menu: [
        { label: "Все ресурсы", route: "/courses/resources", icon: "template" },
        {
          label: "Закладки",
          route: "/courses/resources?filter=saved",
          icon: "mark",
        },
      ],
      body: choose(listing, target, saved, returnTo, note, bundle, parent),
    }),
  );
}
