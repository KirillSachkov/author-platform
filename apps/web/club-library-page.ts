import { toolGrid } from "./tool-card.js";
import { actions, diagram } from "./resource-overview.js";
import { withoutPersonalLinks } from "./delivery-text.js";
import { heading, previewDialog } from "./resource-detail.js";
import { fileBrowser, fileCount } from "./resource-files.js";
import { catalogueQuery } from "./resource-links.js";
import { readPlacement } from "./resource-placement.js";
import { resourceFeed } from "../../packages/contracts/resources.js";
import { retiredPage, servicePage, toolPage } from "./tool-page.js";
import {
  editionTools,
  entryIcon,
  kindNames,
  listed,
  partRoute,
  plainKind,
  sectionTools,
  setRoute,
  showing,
  systemOf,
  toolsMenu,
  toolsRoute,
  type Catalogue,
  type Kind,
  type Shelf,
} from "./tools.js";
import { icon } from "./graphics.js";
import type { ServerResponse } from "node:http";
import {
  requiredParts,
  libraryFile,
  libraryFiles,
  libraryCatalogue,
  type LibraryTarget,
  libraryPath,
  memberPath,
  connectionList,
  requestReply,
} from "../../packages/contracts/club-library.js";
import { cabinetPage, isMember, type Reader } from "./cabinet-shell.js";
import { clubRoute } from "./entry-route.js";
import { escapeHtml as h } from "./html.js";
import { introPart, libraryFailure } from "./club-library-view.js";

const home = "/club-library";
const back = `<a class="link" href="${toolsRoute}">← Инструменты</a>`;

function choose(
  listing: ReturnType<typeof libraryFiles.parse>,
  target: LibraryTarget,
  saved: boolean | undefined,
  returnTo: string,
  note: string,
  outline: ReturnType<typeof libraryCatalogue.parse>["bundles"][number],
  handover: boolean,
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
  const download = collection
    ? "Подборка"
    : primary
      ? "Инструмент"
      : "Весь комплект";
  const guide = outline.showcase
    ? undefined
    : outline.components.find((c) => c.id === outline.guideComponentId);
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
  const collectionView = collection && outline.showcase;
  const services = new Set(
    collectionView?.entries
      .filter((e) => e.kind === "service")
      .map((e) => e.id),
  );
  const links = (ids: string[]) =>
    ids
      .map(
        (id) =>
          `<a class="link" href="${h(componentLink(id))}">${h(outline.components.find((c) => c.id === id)!.title)}</a>`,
      )
      .join(", ");
  const roots = collection?.components ?? (part ? [part] : bundle.required);
  const serviceRoots = roots.filter((id) => services.has(id));
  function group(title: string, ids: string[]) {
    const rows = bundle.components
      .filter((c) => ids.includes(c.id))
      .map((c) => {
        if (services.has(c.id))
          return `<li><strong>${h(c.title)}</strong> <small>${c.version}</small><p>${h(c.purpose)}</p></li>`;
        return `<li>
    <a href="${h(componentLink(c.id))}"><span>${h(c.title)} <small>${c.version}</small></span>${c.id === guide?.id ? "<small>Документация</small>" : ""}</a>
    <p>${h(c.purpose)}</p>
    ${!collection && c.required.length ? `<p>Обязательные зависимости – ${links(c.required)}</p>` : ""}</li>`;
      });
    return rows.length
      ? `<h3>${title}</h3><ul class="rs-parts">${rows.join("")}</ul>`
      : "";
  }
  function collectionCards() {
    if (!collection) return [];
    if (collectionView)
      return editionTools(outline).tools.flatMap((t) => {
        const key =
          t.target && "componentId" in t.target && t.target.componentId;
        return key && roots.includes(key)
          ? [{ ...t, href: componentLink(key), saved: undefined }]
          : [];
      });
    // A v1 collection orders its own cards, including the intro hidden in the catalogue.
    return roots.flatMap((id) => {
      const item = bundle.components.find((c) => c.id === id);
      if (!item || id === guide?.id) return [];
      const kind = plainKind(item);
      return [
        {
          title: item.title,
          summary: item.purpose,
          href: componentLink(id),
          label: kindNames[kind].one,
          icon: entryIcon(bundle, kind, undefined),
        },
      ];
    });
  }
  const cards = collectionCards();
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
    ? "В подборку входят только перечисленные инструменты и их обязательные зависимости."
    : primary
      ? dependencies.length
        ? "Вместе с инструментом ты получишь все обязательные зависимости."
        : "Инструмент можно получить отдельно, без других частей комплекта."
      : "С агентом можно выбрать часть комплекта. Кнопка «Скачать всё» сохраняет весь комплект.";
  const illustration = overview?.diagram ?? {
    kind: "hub" as const,
    nodes: [
      object.title,
      collection
        ? "Инструменты · " + roots.length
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
        ? "Связи инструмента"
        : "Устройство комплекта",
  };
  return `<article class="page rs-detail" data-resource="${bundle.id}" data-target="${h(JSON.stringify(target))}">
  ${heading(object.title, returnTo, saved, note, undefined, handover)}
  <div class="rs-facts"><span>${collection ? "Подборка" : primary ? kindNames[plainKind(primary)].one : "Комплект"} · ${primary?.version ?? bundle.version} · ${fileCount(files.length)}</span>
  <a href="#composition" class="link">Полный состав (${bundle.components.length})</a>${primary || collection ? `<span><a href="${h(path + context)}">Комплект «${h(bundle.title)}» · ${bundle.version}</a></span>` : ""}</div>
  <p class="rs-lead">${h(withoutPersonalLinks(object.purpose))}</p>
  <div class="rs-toolbar">${
    handover
      ? `<form id="cl-choice" method="post">
  <button type="submit" class="btn btn-acc">${icon("clip", 17)}Скопировать для агента</button>
  </form>`
      : ""
  }<div class="rs-download"><button class="btn btn-line" data-rs="archive">Скачать всё</button><small>${download} · ZIP</small></div></div>
  ${handover ? `<p class="rs-hint">Вставь поручение в чат с агентом. Для получения файлов подтверди код и состав в кабинете. Изменения в проекте согласуй отдельно.</p>` : ""}
  <p role="status"></p><textarea hidden readonly data-copy rows="8" aria-label="Текст для копирования"></textarea>
  ${fileBrowser(files)}
  <section class="rs-readme"><h2>Описание</h2>
  ${overview && overview.summary !== object.purpose ? `<p>${h(withoutPersonalLinks(overview.summary))}</p>` : ""}
  ${diagram(illustration)}
  <p>${scope} Агент сохранит файлы и инструкции в новой папке. Установку и запуск согласуй с ним, если они понадобятся.</p>
  ${guide && guide.id !== part ? `<a class="link rs-guide" href="${h(componentLink(guide.id))}">Памятка комплекта – ${h(guide.title)}</a>` : ""}
  ${external ? `<div><p>Внешние источники открываются отдельно. Их содержимое не входит в архив.</p>${external}</div>` : ""}</section>
  <section data-included><h2 tabindex="-1" id="composition">Полный состав (${bundle.components.length})</h2>
  ${collection ? (cards.length ? `<div aria-label="Инструменты подборки">${toolGrid(cards, { kinds: true })}</div>` : "") : group(primary ? "Инструмент" : "Основа", roots)}
  ${collection && guide && roots.includes(guide.id) ? group("Документация", [guide.id]) : ""}
  ${group("Служебные компоненты", serviceRoots)}
  ${group("Обязательные зависимости", dependencies)}
  ${group("Дополнения", bundle.optional)}
  ${extra.length ? `<h3>Дополнения вне выдачи</h3><p>${links(extra)}</p>` : ""}
  ${skills.length ? `<h3>Скиллы (${skills.length})</h3><ul class="rs-parts">${skills.join("")}</ul>` : ""}
  </section>
  ${handover ? previewDialog() : ""}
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

const missing = (words = "") =>
  `<h1>Инструмент недоступен</h1>${words ? `<p>${words}</p>` : ""}${back}`;
const frame = (body: string) =>
  `<div class="page cl-page cl-stack">${body}</div>`;
type Request = (path: string, body?: string) => Promise<Response>;
type Bundle = Catalogue["bundles"][number];
interface Place {
  cabinet: Reader;
  request: Request;
  params: URLSearchParams;
  bookmarks: LibraryTarget[];
  /** The lesson a link came from: the way back and the words of its author. */
  lesson?: { back: string; note: string } | undefined;
}
interface Page {
  title: string;
  body: string;
  on?: Kind;
  status?: number;
}
const refusal = (status: number): Page => ({
  title: "Инструмент недоступен",
  body: frame(missing(status === 404 ? "" : libraryFailure(status))),
  status,
});

function collectionContext(
  bundle: Bundle,
  params: URLSearchParams,
  part?: string,
  collectionId?: string,
) {
  const origin = collectionId ?? params.get("fromCollection");
  if (!origin || (!collectionId && params.get("edition") !== bundle.version))
    return;
  const collection = bundle.collections?.find((c) => c.id === origin);
  if (!collection) return;
  const { selected } = requiredParts(bundle, collection.components);
  if (part && !selected.has(part)) return;
  return {
    id: collection.id,
    selected,
    href: `${home}/collection/${bundle.id}/${bundle.version}/${collection.id}${catalogueQuery(params)}`,
    label: collection.title,
  };
}

/** A page of an edition with the showcase. */
async function shelfPage(
  bundle: Shelf,
  wanted: string,
  { cabinet, request, params, bookmarks, lesson }: Place,
): Promise<Page> {
  const { tools, quiet } = editionTools(bundle, bookmarks);
  const byId = new Map(tools.map((t) => [t.entry!.id, t]));
  const tool = byId.get(wanted);
  const wayBack = (kind: Kind) => {
    if (lesson) return { href: lesson.back, label: "", lesson: true };
    if (tool?.fileContext) return tool.fileContext;
    const origin =
      !systemOf(bundle) && collectionContext(bundle, params, wanted);
    if (origin) return origin;
    return listed.some((k) => k === kind)
      ? { href: toolsRoute + "?kind=" + kind, label: kindNames[kind].many }
      : { href: toolsRoute, label: "Инструменты" };
  };
  const note = lesson?.note ?? "";
  if (!tool) {
    const other = quiet.find(
      ({ target: t }) => t && "componentId" in t && t.componentId === wanted,
    );
    if (!other) return refusal(404);
    const way = wayBack(other.kind);
    return {
      title: other.title,
      body:
        other.kind === "service"
          ? servicePage(bundle, other, way, note)
          : retiredPage(bundle, other, byId, way, note),
    };
  }
  const entry = tool.entry!;
  const paths = "text" in entry ? entry.text : undefined;
  const path = paths?.find((p) => p === params.get("file")) ?? paths?.[0];
  let file;
  if (path) {
    const reply = await request(
      libraryPath + "/file",
      JSON.stringify({ target: tool.target, path }),
    );
    if (reply.status === 403 || reply.status === 409)
      return refusal(reply.status);
    // The rest of the page does not depend on one text.
    if (reply.ok) file = libraryFile.parse(await reply.json());
  }
  return {
    title: tool.title,
    on: tool.fileContext ? "system" : tool.kind,
    body: toolPage({
      bundle,
      tools: byId,
      tool,
      entry,
      back: wayBack(tool.kind),
      note,
      params,
      file,
      handover: isMember(cabinet),
    }),
  };
}

/** Legacy addresses with their own file projection, including standalone collections. */
async function plainPage(
  bundle: Bundle,
  address: { part?: string; version?: string; collectionId?: string },
  { cabinet, request, params, bookmarks, lesson }: Place,
): Promise<Page> {
  const { part, collectionId } = address;
  const component = bundle.components.find((c) => c.id === part);
  const collection = bundle.collections?.find((c) => c.id === collectionId);
  if (
    (part && !component) ||
    (collectionId && (!collection || bundle.version !== address.version))
  )
    return refusal(404);
  // Navigation context never changes the target sent to /files or /select.
  const parent = lesson
    ? undefined
    : collectionContext(bundle, params, part, collectionId);
  const returnTo =
    lesson?.back ??
    (parent && !collection ? parent.href : toolsRoute + catalogueQuery(params));
  const { id, version } = bundle;
  const target: LibraryTarget = collectionId
    ? { id, version, collectionId }
    : part
      ? { id, version, componentId: part }
      : { id, version, whole: true };
  const contents = await request(
    libraryPath + "/files",
    JSON.stringify(target),
  );
  if (!contents.ok) return refusal(contents.status);
  const saved = collection
    ? undefined
    : bookmarks.some(
        (m) =>
          m.id === id && ("componentId" in m ? m.componentId === part : !part),
      );
  return {
    title: component?.title ?? collection?.title ?? bundle.title,
    ...(component ? { on: plainKind(component) } : {}),
    body: choose(
      libraryFiles.parse(await contents.json()),
      target,
      saved,
      returnTo,
      lesson?.note ?? "",
      bundle,
      isMember(cabinet),
      parent,
    ),
  };
}

export async function serveLibrary(
  res: ServerResponse,
  url: URL,
  cabinet: Reader | null,
  request: Request,
) {
  const path = url.pathname;
  const params = url.searchParams;
  res.setHeader("Referrer-Policy", "no-referrer");
  if (!clubRoute.test(path)) {
    res.writeHead(404).end();
    return;
  }
  const redirect = (location: string) => {
    res.writeHead(303, { Location: location }).end();
  };
  if (!cabinet)
    return redirect("/account?returnTo=" + encodeURIComponent(path));
  const [, , kind, id, leaf, collectionId] = path.split("/");
  const mcp = kind === "mcp";
  const ticket = kind === "confirm" ? id : undefined;
  const readOwn = () =>
    mcp
      ? request(memberPath + "/manage", JSON.stringify({ action: "list" }))
      : ticket
        ? request(
            libraryPath + "/request",
            JSON.stringify({ action: "inspect", id: ticket }),
          )
        : undefined;
  const [own, library, ordinary] = await Promise.all([
    readOwn(),
    request(libraryPath + "/catalogue"),
    request("/api/v1/courses/resources"),
  ]);
  const catalogue = library.ok
    ? libraryCatalogue.parse(await library.json())
    : undefined;
  const section = sectionTools(
    catalogue,
    ordinary.ok ? resourceFeed.parse(await ordinary.json()).resources : [],
  );
  const show = (page: Page, on: Kind | "mcp" | undefined = page.on) => {
    res.statusCode = page.status ?? 200;
    res.end(
      cabinetPage({
        title: page.title,
        cabinet,
        section: "resources",
        scripts: ["/club-library.js", "/resources.js", "/tools.js"],
        menu: catalogue
          ? toolsMenu(
              cabinet,
              section,
              on,
              kind === "set" || kind === "collection" ? id : undefined,
            )
          : [],
        body: page.body,
      }),
    );
  };
  const refuse = (title: string, status: number) =>
    show({
      title,
      body: frame(
        `<h1>${title}</h1><p>${libraryFailure(status)}</p>${status === 403 ? '<a class="link" href="/club">Подписка</a>' : back}`,
      ),
      status,
    });
  if (own) {
    const title = mcp ? "Подключение MCP" : "Разовое получение";
    if (!own.ok) return refuse(title, own.status);
    const data: unknown = await own.json();
    const body = frame(ticket ? confirm(ticket, data) : connections(data));
    return show({ title, body }, mcp ? "mcp" : undefined);
  }
  if (!catalogue) return refuse("Инструменты", library.status);
  // The list stands at the common address of the section.
  if (!kind) return redirect(toolsRoute + catalogueQuery(params));
  const bundle = catalogue.bundles.find((b) => b.id === id);
  if (!bundle) return show(refusal(404));
  const part = kind === "set" ? leaf : undefined;
  const { bookmarks } = catalogue;
  const place: Place = { cabinet, request, params, bookmarks };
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
      return show(refusal(404));
    place.lesson = ref;
  }
  const system = systemOf(bundle);
  // A former address of a part: the part now stands on the page itself.
  const former = part && part === system?.id ? params.get("part") : null;
  if (former && system?.parts.some((p) => p.collectionId === former)) {
    params.delete("part");
    const rest = params.size ? "?" + params.toString() : "";
    return redirect(
      partRoute(bundle, system.id, former).replace("#", rest + "#"),
    );
  }
  if (part && showing(bundle))
    return show(await shelfPage(bundle, part, place));
  if (system) {
    const same = system.parts.some((p) => p.collectionId === collectionId);
    return redirect(
      same
        ? partRoute(bundle, system.id, collectionId!)
        : setRoute(bundle, system.id),
    );
  }
  show(
    await plainPage(
      bundle,
      collectionId ? { version: leaf!, collectionId } : part ? { part } : {},
      place,
    ),
  );
}
