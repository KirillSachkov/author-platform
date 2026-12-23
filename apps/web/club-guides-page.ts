import {
  guideWorkspace,
  collectionArt,
  type Guide,
  type GuideCommand,
} from "../../packages/contracts/club-guides.js";
import type { LibraryCard } from "../../packages/contracts/learning.js";
import { readLibrary } from "./knowledge-reader.js";
import type { z } from "zod";
import {
  backBar,
  editPage,
  field,
  inlineAuthorModes,
  option,
  segment,
  select,
  titleField,
} from "./author-page.js";
import { authorClub, authorGuides } from "./author-routes.js";
import {
  cabinetOrNull,
  cabinetPage,
  backBar as readerBar,
} from "./cabinet-shell.js";
import { workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { materialKind } from "./linked-recording.js";

const path = "/api/v1/courses/club/guides";
type Workspace = z.infer<typeof guideWorkspace>;
const command = (action: GuideCommand["action"]) => JSON.stringify({ action });
const route = (id: string) => `${authorGuides}/${id}`;

// The list of targets stays at hand on a computer and opens as a sheet elsewhere.
function picker(kind: Guide["kind"]) {
  const kinds = [
    ["", "Всё"],
    ["material", "Материалы"],
    ["collection", "Подборки"],
    ["course", "Курсы"],
    ["community", "Чат"],
  ] as const;
  const navigation = kind === "navigation";
  return `<dialog class="edlg picker" id="picker" aria-labelledby="picker-title"><div class="edlgh"><h2 class="h2" id="picker-title">${navigation ? "Добавить ссылку" : "Добавить материал или урок"}</h2><button type="button" class="ib pickx" data-close-dialog aria-label="Закрыть">${workIcon("close")}</button></div><span class="inp ph">${workIcon("search", 18)}<input type="search" form="no-form" data-search aria-label="Найти публикацию" placeholder="${navigation ? "Найти материал, курс, подборку" : "Найти материал или урок"}"></span>${navigation ? `<div class="chips" role="group" aria-label="Что искать">${kinds.map(([value, label], i) => `<button type="button" class="chip${i ? "" : " on"}" aria-pressed="${!i}" data-target-kind="${value}">${label}</button>`).join("")}</div>` : ""}<div class="rows" data-choices></div></dialog>`;
}
// How a row of each target looks: its icon and what it is.
function looks(workspace: Workspace, cards: LibraryCard[]) {
  const facts = new Map(cards.map((c) => [c.id, c]));
  return Object.fromEntries(
    workspace.targets.map((t): [string, { icon: string; note: string }] => {
      const key = t.kind + t.id;
      if (t.kind === "course") return [key, { icon: "course", note: "Курс" }];
      if (t.kind === "community")
        return [key, { icon: "community", note: "Чат" }];
      if (t.kind === "collection") {
        const guide = workspace.guides.find((g) => g.id === t.id);
        const count = guide?.published?.sections.flatMap((s) => s.steps).length;
        return [
          key,
          { icon: "collection", note: `Подборка${count ? " · " + count : ""}` },
        ];
      }
      const card = facts.get(t.id);
      const fact = card?.fact;
      const kind = materialKind(t.id, fact);
      return [
        key,
        {
          icon: kind === "file" ? "clip" : kind === "video" ? "video" : "text",
          note: card?.live
            ? "Запись эфира"
            : `Материал${kind === "text" && fact?.minutes ? ` · ${fact.minutes} мин` : ""}`,
        },
      ];
    }),
  );
}
function editor(workspace: Workspace, current: Guide, cards: LibraryCard[]) {
  const navigation = current.kind === "navigation";
  const actions = `${inlineAuthorModes()}<button class="btn sm acc" form="guide" name="publish" data-edit-action>Опубликовать</button>`;
  const saving = `<div class="saving"><button class="btn line" data-save>Сохранить черновик</button></div>`;
  const scopes = workspace.guides
    .filter((g) => g.kind === "navigation")
    .sort((a, b) => Number(Boolean(a.scope)) - Number(Boolean(b.scope)))
    .map((g) => {
      const label = g.scope
        ? (workspace.targets.find(
            (t) => t.kind === "course" && t.id === g.scope,
          )?.title ?? g.draft.title)
        : "Клуб";
      return `<a class="segb${g.id === current.id ? " on" : ""}" href="${route(g.id)}"${g.id === current.id ? ' aria-current="page"' : ""}>${h(label)}</a>`;
    });
  const designs: Record<(typeof collectionArt.options)[number], string> = {
    models: "Модели",
    cost: "Расходы",
    prompts: "Промпты",
    context: "Контекст",
    skills: "Скиллы",
    harness: "Харнес",
    orchestration: "Оркестрация",
    verification: "Проверка",
    tools: "Инструменты",
  };
  const art = field(
    "Обложка",
    select(
      "cover",
      option("", "Автоматически", !current.draft.cover) +
        collectionArt.options
          .map((key) => option(key, designs[key], current.draft.cover === key))
          .join(""),
    ),
  );
  const head = navigation
    ? `<div style="display: flex; align-items: center; gap: 12px"><span class="pl gold">${workIcon("sign")}</span><span class="rt">${titleField(current.draft.title, "font-size: 26px")}<span class="rts"></span></span></div><nav class="seg" style="margin-top: 16px; max-width: 420px" aria-label="Навигация">${scopes.join("")}</nav><div class="sh"><h2 class="h2">Разделы</h2></div>`
    : `<h1 class="sr">${h(current.draft.title)}</h1>${field("Название", `<input class="inp" style="font-size: 18px; font-weight: 700" name="title" value="${h(current.draft.title)}" maxlength="200" required>`)}${art}<div class="sh"><h2 class="h2">Материалы · <span data-count></span></h2></div>`;
  const add = navigation
    ? `<button type="button" class="addb wide" style="margin-top: 12px" data-add-section>${workIcon("plus", 16)}Раздел</button>`
    : `<button type="button" class="addb wide" style="margin-top: 12px" data-add-step>${workIcon("plus", 16)}Добавить материал или урок</button><button type="button" class="addb wide" style="margin-top: 8px" data-add-section>${workIcon("plus", 16)}Раздел</button>`;
  const targets = workspace.targets.filter(
    (t) => navigation || t.kind === "material",
  );
  // Icons of every kind, for the rows the client draws.
  const icons = {
    text: "text",
    video: "video",
    clip: "clip",
    course: "grid",
    collection: "stack",
    community: "chat",
    drag: "drag",
    close: "close",
    edit: "edit",
    plus: "plus",
    add: "plus",
  };
  const graphics = Object.entries(icons)
    .map(
      ([name, mark]) =>
        `<template data-icon="${name}">${workIcon(mark, name === "drag" || name === "plus" ? 18 : ["close", "edit", "add"].includes(name) ? 16 : 17)}</template>`,
    )
    .join("");
  return `${backBar(navigation ? "Кабинет автора" : "Подборки", authorGuides, actions)}<div class="pg"><section data-preview-panel class="card" hidden></section><form class="two" id="guide" data-edit-panel data-guide-editor data-kind="${current.kind}" data-version="${current.version}" data-id="${current.id}"><div>${head}<div data-sections></div>${add}${saving}</div><div class="aside pickside">${picker(current.kind)}</div></form></div><template data-draft>${h(JSON.stringify(current.draft.sections))}</template><template data-targets>${h(JSON.stringify(targets))}</template><template data-looks>${h(JSON.stringify(looks(workspace, cards)))}</template>${graphics}`;
}
function list(workspace: Workspace) {
  const group = (kind: Guide["kind"], title: string, mark: string) => {
    const guides = workspace.guides.filter((g) => g.kind === kind);
    return guides.length
      ? `<div class="sh"><h2 class="h2">${title}</h2></div><div class="rows">${guides.map((g) => `<a class="row" href="${route(g.id)}"><span class="pl${kind === "navigation" ? " gold" : ""}">${workIcon(mark, 18)}</span><span class="rt"><span class="rtt">${h(g.draft.title)}</span><span class="rts">${kind === "collection" ? "Подборка" : h(workspace.targets.find((t) => t.kind === "course" && t.id === g.scope)?.title ?? "Клуб")}</span></span>${g.published ? "" : '<span class="badge draft">Черновик</span>'}${workIcon("chev", 18)}</a>`).join("")}</div>`
      : "";
  };
  const courses = workspace.targets
    .filter((t) => t.kind === "course")
    .map((t) => option(t.id, t.title))
    .join("");
  const form = `<form class="card" style="display: flex; flex-direction: column; gap: 14px" data-new-guide><h2 class="h2">Новый черновик</h2>${segment(
    "kind",
    "Тип",
    [
      ["collection", "Подборка"],
      ["navigation", "Навигация"],
    ],
    "collection",
  )}<div data-scope hidden>${field("Навигация для", select("scope", option("", "Клуб") + courses))}</div>${field("Название", '<input class="inp" name="title" maxlength="200" required>')}<button class="btn acc">Создать черновик</button></form>`;
  return `${backBar("Клуб", authorClub)}<div class="pg"><h1 class="h1">Подборки и навигация</h1><div class="two" style="margin-top: 18px"><div class="lists">${group("navigation", "Навигация", "sign") + group("collection", "Подборки", "stack") || '<p class="fine">Подборок пока нет.</p>'}</div><div class="aside">${form}</div></div></div>`;
}
// `page` is a complete document for the author's cabinet.
export async function editorPage(cookie: string, id: string | null) {
  const notice = async (status: number, title: string) => ({
    status,
    page: cabinetPage({
      title,
      cabinet: await cabinetOrNull(cookie),
      section: "home",
      bars: readerBar("Главная", "/"),
      body: `<div class="page narrow cpage"><div class="emptycard"><h1 class="bt">${title}</h1>${status === 401 ? '<a class="btn btn-pri" href="/account">Войти</a>' : ""}</div></div>`,
    }),
  });
  const r = await fetch(new URL(path, process.env.API_URL), {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: command("list"),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) return notice(r.status, "Доступ к редактору закрыт");
  const workspace = guideWorkspace.parse(await r.json());
  const current = workspace.guides.find((g) => g.id === id);
  if (id && !current) return notice(404, "Черновик не найден");
  return {
    status: 200,
    page: editPage({
      title: current?.draft.title ?? "Подборки и навигация",
      active: "club",
      body: current
        ? editor(workspace, current, await readLibrary(cookie).catch(() => []))
        : list(workspace),
      scripts: ["/club-guides.js"],
    }),
  };
}
