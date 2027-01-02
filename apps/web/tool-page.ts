import { type LibraryDownload } from "../../packages/contracts/club-library.js";
import { withoutPersonalLinks } from "./delivery-text.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import { plural } from "./cabinet-shell.js";
import { bookmark } from "./resource-tile.js";
import { previewDialog } from "./resource-detail.js";
import { begin, installChosen, offer, offerOne } from "./tool-composition.js";
import { githubMark, sign } from "./tool-icons.js";
import {
  chainOf,
  finishNode,
  flowView,
  partsView,
  performer,
  performerNode,
  person,
  prose,
  sceneView,
  startNode,
  type Node,
} from "./tool-scene.js";
import { exampleText, fileText } from "./tool-text.js";
import {
  composition,
  entryIcon,
  manualOf,
  partRoute,
  setRoute,
  systemOf,
  type Shelf,
  type Shown,
  type Tool,
} from "./tools.js";
import { toolGrid } from "./tool-card.js";

type Entry<K extends Shown["kind"]> = Extract<Shown, { kind: K }>;
export interface OpenFile {
  sha256: string;
  path: string;
  data: string;
}
export interface ToolView {
  bundle: Shelf;
  /** All the cards of this edition by their ids. */
  tools: Map<string, Tool>;
  tool: Tool;
  entry: Shown;
  back: { href: string; label: string; lesson?: boolean };
  note: string;
  params: URLSearchParams;
  file?: OpenFile | undefined;
  /** A member can hand the files over by a one-time request. */
  handover: boolean;
}

const title = (text: string, id = "") =>
  `<h2 class="tl-h2"${id ? ` id="${id}"` : ""}>${text}</h2>`;
const copy = (text: string | null, label: string, disabled = false) =>
  `<button type="button" class="tl-cp"${disabled ? " disabled" : ""} data-copy-text${text === null ? "" : `="${h(text)}"`} aria-label="${h(label)}">${sign("copy")}</button>`;
const lower = (text: string) =>
  // «Git и агент» keeps its capital, «Нужен Git» loses it inside a sentence.
  /^[А-ЯЁ][а-яё\s]/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text;
const sentence = (text: string) => text.replace(/[.\s]+$/, "") + ".";

export function toolHeading(
  tool: Pick<Tool, "title" | "label" | "icon" | "saved">,
  back: ToolView["back"],
  note = "",
  removeOnly = false,
) {
  const context = withoutPersonalLinks(note).trim();
  const label = back.lesson ? "Назад к материалу" : "Назад: " + back.label;
  return `<div class="hero object-heading"><a data-back ${back.lesson ? "data-return" : "data-tool-back"} href="${h(back.href)}" title="${h(label)}" aria-label="${h(label)}">${icon("arrow", 20)}</a>${tool.icon(46)}<h1 class="h1">${h(tool.title)} <span class="tl-kind">${h(tool.label)}</span></h1>${bookmark(tool.title, tool.saved, removeOnly)}</div>
  ${back.lesson ? `<p class="rs-context" data-context ${context ? "" : "hidden"}>${h(context)}</p>` : ""}`;
}
/** What the page gives: the tool with its requirements or the chosen parts of the system. */
export const article = (
  tool: Pick<Tool, "target" | "resource">,
  body: string,
  download: LibraryDownload | undefined = tool.target,
) =>
  `<article class="page rs-detail tl tl-page" data-resource="${tool.resource ?? tool.target!.id}"${tool.target ? ` data-target="${h(JSON.stringify(tool.target))}" data-download="${h(JSON.stringify(download))}"` : ""}>${body}</article>`;

function rows(
  list: { title: string; text: string }[],
  { ordered = false, ask = false } = {},
) {
  const tag = ordered ? "ol" : "ul";
  return `<${tag} class="tl-rows${ordered ? " tl-num" : ""}">${list.map((r) => `<li><b>${ask ? `«${h(r.title)}»` : prose(r.title)}</b><span>${prose(r.text)}</span>${ask ? copy(r.title, "Скопировать просьбу «" + r.title + "»") : ""}</li>`).join("")}</${tag}>`;
}
const openIn = (node: Tool, name: string) =>
  `<a class="btn btn-sec sm" href="${h(node.href)}" data-tool>Открыть ${name}</a>`;
const openWord = {
  pipeline: "пайплайн",
  skill: "скилл",
  program: "программу",
  file: "файл",
  system: "систему",
};
const head = (name: string, kind = "", href = "") =>
  `<div class="tl-ph"><h2>${href ? `<a href="${h(href)}" data-tool>${h(name)}</a>` : h(name)}</h2>${kind ? `<small class="tl-kind">${h(kind)}</small>` : ""}</div>`;

/** A case of the author: the words, then the picture of it. */
function usage({ entry, tool }: ToolView) {
  const words = (entry.usage ?? "")
    .split(/\n\s*\n/)
    .filter((text) => text.trim())
    .map((text) => `<p class="tl-p">${prose(text)}</p>`)
    .join("");
  return (
    (words ? title("Как я этим пользуюсь") + words : "") +
    sceneView(entry.scene, tool.icon(44))
  );
}

/** The same page in another state. What came with the address stays in it. */
function at(
  { params }: ToolView,
  change: Record<string, string>,
  anchor: string,
) {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(change))
    if (value) next.set(key, value);
    else next.delete(key);
  return "?" + next.toString() + "#" + anchor;
}

/** A tool as a node: the same words open under the diagram and on its own page. */
function toolNode(view: ToolView, tool: Tool): Node {
  const entry = tool.entry!;
  return {
    id: entry.id,
    href: at(view, { node: entry.id }, "scheme"),
    label: tool.title,
    kind: tool.label.toLowerCase(),
    icon: tool.icon,
    pane: `${head(tool.title, tool.label, tool.href)}<p>${prose(entry.lead ?? entry.summary)}</p>${sceneView(entry.scene, tool.icon(44))}${openIn(tool, openWord[entry.kind])}`,
  };
}

// ---- One kind after another ----

function pipeline(view: ToolView, entry: Entry<"pipeline">) {
  const { flow, members } = entry;
  const nodes = new Map<string, Node>();
  const add = (node: Node) => nodes.set(node.id, node);
  const place = (id: string, name: string, words: string) => ({
    id,
    href: at(view, { node: id }, "scheme"),
    pane: `${head(name, id === startNode || id === finishNode ? "Человек" : "Исполнитель")}<p>${prose(words)}</p>`,
  });
  add(person(place(startNode, "Ты начинаешь", flow.start)));
  const shown = new Set(chainOf(flow));
  for (const { helpers } of flow.steps) helpers?.forEach((id) => shown.add(id));
  for (const id of shown) add(toolNode(view, view.tools.get(id)!));
  flow.steps.forEach((step, index) => {
    if ("performer" in step)
      add(
        performer(place(performerNode(index), "Исполнитель", step.performer)),
      );
  });
  add(person(place(finishNode, "Ты получаешь", flow.finish)));
  const rest = members.filter((id) => !shown.has(id));
  return (
    title("Из чего состоит") +
    flowView(flow, nodes, view.params.get("node") ?? "") +
    (rest.length
      ? title("Остальные скиллы") +
        toolGrid(rest.map((id) => view.tools.get(id)!))
      : "")
  );
}

/** What is switched off comes from the address: «Назад» brings the same choice. */
function chosen(view: ToolView) {
  const all = composition(view.bundle);
  const without = new Set(view.params.get("without")?.split(","));
  const off = all.parts.map((p) => p.id).filter((id) => without.has(id));
  return { all, off, choice: installChosen(all, off) };
}
function system(view: ToolView, entry: Entry<"system">) {
  const { bundle, tools } = view;
  const collections = new Map(bundle.collections?.map((c) => [c.id, c]));
  return (
    title("Из чего состоит") +
    partsView(
      entry.parts.map(({ collectionId, icon }) => {
        const part = collections.get(collectionId)!;
        const inside = part.components.map((key) => tools.get(key)!);
        return {
          ...part,
          icon: entryIcon(bundle, "service", icon ?? inside[0]?.entry?.icon),
          tools: inside.map((t) => ({ ...t, label: partLabel(t) })),
        };
      }),
    )
  );
}
/** The choice stands beside the request it changes. A switch is a link to the other choice. */
function pick(view: ToolView) {
  const { all, off } = chosen(view);
  return `<p class="tl-p">Выключи лишнее. В архив попадёт остальное и то, без чего оно не работает.</p><div class="tl-pick" role="group" aria-label="Части системы" data-composition="${h(JSON.stringify(all))}">${all.parts
    .map(({ id, title }) => {
      const other = off.includes(id)
        ? off.filter((key) => key !== id)
        : [...off, id];
      const href = at(view, { without: other.join(",") }, "install");
      return `<a class="tl-sw" role="switch" href="${h(href)}" data-switch="${id}" aria-checked="${!off.includes(id)}"><i></i><span>${h(title)}</span></a>`;
    })
    .join("")}</div>`;
}
const partLabel = ({ entry, label }: Tool) => {
  if (entry?.kind === "file") return "Файл";
  return entry?.kind === "pipeline"
    ? label +
        ", " +
        plural(entry.members.length, ["скилл", "скилла", "скиллов"])
    : label;
};

function program(view: ToolView, entry: Entry<"program">) {
  const { bundle } = view;
  const image = bundle.showcase.images?.find((i) => i.id === entry.imageId);
  return (
    (image
      ? `<img class="tl-shot" src="${h(imageRoute(bundle, image.id))}" width="${image.width}" height="${image.height}" alt="${h(image.alt)}">`
      : "") + (entry.features ? title("Что умеет") + rows(entry.features) : "")
  );
}
const skill = (entry: Entry<"skill">) =>
  entry.steps
    ? title("Что происходит") + rows(entry.steps, { ordered: true })
    : "";
const notes = (entry: Entry<"skill" | "file">) =>
  entry.notes ? title("Что здесь написано") + rows(entry.notes) : "";
const fileName = (path: string) => path.split("/").pop()!;
// The tabs are links: a file is read without a script, one at a time.
const fileTabs = (view: ToolView, paths: string[]) =>
  paths.length > 1
    ? `<nav class="tl-ft" aria-label="Файлы">${paths.map((p) => `<a href="${h(at(view, { file: p }, "text"))}" data-file${p === view.file?.path ? ' aria-current="true"' : ""}>${h(fileName(p))}</a>`).join("")}</nav>`
    : "";
function fileBody(view: ToolView, entry: Entry<"file">) {
  const { file } = view;
  if (!file) return notes(entry) + unavailable;
  return (
    notes(entry) +
    title("Куда положить") +
    `<p class="tl-p">${prose(entry.where)}</p>` +
    title("Сам файл", "text") +
    `<section data-file-region>${fileTabs(view, entry.text)}<div class="tl-cod tl-tp" data-copy-scope><b>${h(fileName(file.path))}</b><div data-copy-source data-sha256="${h(file.sha256)}" data-path="${h(file.path)}" data-name="${h(fileName(file.path))}">${exampleText(file.data, entry.highlight)}</div>${copy(null, "Скопировать файл")}</div></section>` +
    (entry.highlight
      ? '<p class="tl-note">Выделенное – пример, замени на своё.</p>'
      : "")
  );
}
const unavailable =
  '<p class="tl-none">Не удалось открыть текст. Обнови страницу.</p>';
function skillText(view: ToolView, entry: Entry<"skill">) {
  const { file, params } = view;
  if (!entry.text) return notes(entry);
  const full = params.get("full") === "1";
  const other = at(view, { full: full ? "" : "1" }, "text");
  return (
    notes(entry) +
    title("Сам скилл", "text") +
    (file
      ? `<div class="tl-file" data-file-region>${fileTabs(view, entry.text) || `<div class="tl-ft"><b>${h(fileName(file.path))}</b></div>`}<div class="tl-src${full ? "" : " tl-cut"}">${fileText(file.path, file.data)}</div><a class="tl-all" data-full href="${h(other)}">${full ? "Свернуть" : "Показать целиком"}</a></div>`
      : unavailable)
  );
}

// ---- Around the body ----

const imageRoute = (bundle: Shelf, id: string) =>
  `/api/v1/courses/club-library/image/${bundle.id}/${bundle.version}/${id}`;
function strip(caption: string, tools: Tool[], inside = "") {
  return tools.length
    ? `<div class="tl-place"><span>${caption}</span>${tools.map((t) => `<a href="${h(t.href)}" data-tool>${t.icon(28)}${h(t.title)}</a>`).join("")}${inside}</div>`
    : "";
}
/** Where a tool belongs and whom it calls: the same strip on every page. */
function place({ bundle, entry, tool, tools }: ToolView) {
  if (entry.kind === "system") return "";
  const pipelines = [...tools.values()]
    .map((t) => t.entry)
    .filter(
      (e): e is Entry<"pipeline"> =>
        e?.kind === "pipeline" && e.members.includes(entry.id),
    );
  const inPipelines = pipelines.map((p) => {
    const chain = chainOf(p.flow);
    return strip(
      "Входит в",
      [tools.get(p.id)!],
      chain.includes(entry.id)
        ? `<div class="tl-chain">${chain
            .map((id) => tools.get(id)!)
            .map(
              (t) =>
                `<a href="${h(t.href)}" data-tool data-sibling title="${h(t.title)}" aria-label="${h(t.title)}"${t === tool ? ' aria-current="true"' : ""}>${t.icon(28)}</a>`,
            )
            .join("")}</div>`
        : "",
    );
  });
  const whole = systemOf(bundle);
  const inSystem =
    !pipelines.length &&
    whole?.parts.some(({ collectionId }) =>
      bundle.collections
        ?.find((c) => c.id === collectionId)
        ?.components.includes(entry.id),
    );
  return (
    inPipelines.join("") +
    (inSystem ? strip("Входит в", [tools.get(whole!.id)!]) : "") +
    (entry.kind === "skill" && entry.calls
      ? strip(
          "Вызывает",
          entry.calls.map((id) => tools.get(id)!),
        )
      : "")
  );
}

/** The files themselves are in the archive. For the rest it holds only a note. */
const whole = (entry: Shown) =>
  entry.kind === "pipeline" || (entry.kind === "skill" && !!entry.text);
/** The request is about the archive. An edition that names another way keeps its own. */
function packed(entry: Shown) {
  if (entry.kind === "system") return true;
  const own = "install" in entry ? entry.install : undefined;
  const { repository, website } = sourceOf(entry);
  return (
    whole(entry) && !own?.agent && !(own?.terminal && (repository ?? website))
  );
}
function prompt(view: ToolView) {
  const { bundle, entry, tool } = view;
  if (entry.kind === "system") return chosen(view).choice.prompt;
  const own = "install" in entry ? entry.install?.agent : undefined;
  if (own || entry.kind === "file") return own ?? "";
  const { repository, website } = sourceOf(entry);
  const end = entry.kind === "pipeline" ? offer : offerOne;
  if (entry.kind === "program")
    return `Помоги поставить программу ${tool.title} из ${repository ?? website}.\n${end}`;
  const name = (entry.kind === "skill" ? "скилл " : "пайплайн ") + tool.title;
  return packed(entry)
    ? `Изучи ${name} из архива, который я скачал.${begin(manualOf(bundle, [entry.id, ...optionalMembers(view)]))}\n${end}`
    : `Изучи ${name} по ссылке ${repository ?? website}.\n${end}`;
}
/** A standalone pipeline promises all its members. Selecting a system part
    still follows the exact collection and required dependencies of that part. */
function optionalMembers({ bundle, entry }: ToolView) {
  if (entry.kind !== "pipeline") return [];
  const { optional } = bundle.components.find((c) => c.id === entry.id)!;
  return entry.members.filter((id) => optional.includes(id));
}
function install(view: ToolView) {
  const { entry } = view;
  const agent = withoutPersonalLinks(prompt(view));
  if (!agent) return "";
  const terminal =
    "install" in entry && entry.install?.terminal
      ? withoutPersonalLinks(entry.install.terminal)
      : undefined;
  const { count, added } =
    entry.kind === "system"
      ? chosen(view).choice
      : { count: 1, added: undefined };
  const code = (text: string, id: string, label: string) =>
    `<div class="tl-cod" id="${id}"${terminal ? ` role="tabpanel" aria-label="${label}"` : ""} data-copy-scope><div data-copy-source data-prompt>${h(text)}</div>${copy(null, "Скопировать", !count)}</div>`;
  const tabs = terminal
    ? `<div class="tl-seg" role="tablist" aria-label="Способ установки" hidden><button type="button" role="tab" aria-selected="true" aria-controls="by-agent">Через агента</button><button type="button" role="tab" aria-selected="false" tabindex="-1" aria-controls="by-terminal">Терминал</button></div>`
    : "";
  const ways =
    tabs +
    code(agent, "by-agent", "Через агента") +
    (terminal ? code(terminal, "by-terminal", "Терминал") : "");
  const note = added
    ? `<p class="tl-note" data-added${added.length ? "" : " hidden"}>Добавлено, потому что без этого выбранное не работает: <span>${h(added.join(", "))}</span>.</p>`
    : "";
  return `${title("Поставить себе", "install")}<div class="tl-inst">${entry.kind === "system" ? pick(view) : ""}${note}${
    packed(entry)
      ? `<ol class="tl-do"><li><b>Скачай архив</b>${archive("Скачать", !count)}</li><li><b>Отправь агенту архив и эту просьбу</b><p class="tl-note">В терминале вместо файла напиши путь к архиву.</p>${ways}</li></ol>`
      : ways
  }</div>`;
}
const archive = (label: string, empty = false) =>
  `<button type="button" class="btn btn-line" data-rs="archive"${empty ? " disabled" : ""}>${icon("download", 18)}${label}</button>`;
const sourceOf = (entry: Shown) => ({
  repository: "repository" in entry ? entry.repository : undefined,
  website: "website" in entry ? entry.website : undefined,
});
/** The other way: the agent asks for the files itself and the reader confirms the code. */
function handover(view: ToolView) {
  const { handover: allowed, entry } = view;
  const disabled =
    entry.kind === "system" && !chosen(view).choice.count ? " disabled" : "";
  // The source stands in the place of the archive above.
  const files =
    entry.kind === "file" || packed(entry)
      ? ""
      : `<p>В архиве – ${whole(entry) ? "сами файлы" : "памятка по установке и настройке"}.</p>${archive("Скачать архив")}`;
  if (!allowed && !files) return "";
  const request = allowed
    ? `<p>Агент может один раз запросить файлы сам. Скопируй ему поручение, а потом сверь код и состав здесь, в кабинете. Устанавливать и запускать что-либо это не разрешает.</p>
  <form id="cl-choice" method="post"><button type="submit"${disabled} class="btn btn-line">${icon("clip", 17)}Скопировать поручение</button><button type="button"${disabled} class="link" data-preview aria-haspopup="dialog">Посмотреть текст</button></form>
  <p role="status"></p><textarea hidden readonly data-copy rows="8" aria-label="Текст для копирования"></textarea>`
    : "";
  return `<details class="tl-hand"><summary>Другие способы получить файлы</summary>${files}${request}</details>${allowed ? previewDialog() : ""}`;
}

function actions(view: ToolView) {
  const { entry } = view;
  if (entry.kind === "file")
    return `<button type="button" class="btn btn-acc" data-copy-file>Скопировать</button><button type="button" class="btn btn-line" data-save-file>${icon("download", 18)}Скачать</button>`;
  const { repository: source, website: site } = sourceOf(entry);
  const outside = (href: string, inner: string) =>
    `<a class="btn btn-line" href="${h(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;
  const github = source && new URL(source).hostname === "github.com";
  return (
    `<a class="btn btn-acc" href="#install" data-install>Поставить себе</a>` +
    (source
      ? outside(source, github ? githubMark(17) + "GitHub" : "Репозиторий")
      : "") +
    (site ? outside(site, "Сайт") : "")
  );
}
function audience(entry: Shown) {
  if (!("fit" in entry) && !("unfit" in entry)) return "";
  if (!entry.fit && !entry.unfit) return "";
  return `${title("Кому подойдёт")}<ul class="tl-fit">${(entry.fit ?? []).map((t) => `<li>${sign("ok")}<span>${prose(t)}</span></li>`).join("")}${entry.unfit ? `<li class="tl-no">${sign("cross")}<span>Не понадобится, если ${prose(lower(entry.unfit))}</span></li>` : ""}</ul>`;
}
function terms(entry: Shown) {
  if (entry.kind !== "program" || !(entry.needs || entry.limits)) return "";
  const limits = (entry.limits ?? [])
    .map((t) => `<li><i aria-hidden="true"></i><span>${prose(t)}</span></li>`)
    .join("");
  return `<details class="tl-hand"><summary>${[entry.needs ? "Требования" : "", limits ? (entry.needs ? "ограничения" : "Ограничения") : ""].filter(Boolean).join(" и ")}</summary>${entry.needs ? `<p>Понадобится: ${prose(sentence(lower(entry.needs)))}</p>` : ""}${limits ? `<ul class="tl-fit tl-limits">${limits}</ul>` : ""}</details>`;
}

export function toolPage(view: ToolView) {
  const { entry, tool, bundle } = view;
  const body = {
    system: () => system(view, entry as Entry<"system">),
    pipeline: () => pipeline(view, entry as Entry<"pipeline">),
    skill: () =>
      skill(entry as Entry<"skill">) + skillText(view, entry as Entry<"skill">),
    program: () => program(view, entry as Entry<"program">),
    file: () => fileBody(view, entry as Entry<"file">),
  }[entry.kind]();
  const component = bundle.components.find((c) => c.id === entry.id)!;
  const members = optionalMembers(view);
  return article(
    tool,
    `${toolHeading(tool, view.back, view.note)}
  <p class="rs-lead">${prose(entry.lead ?? component.purpose)}</p>
  <div class="tl-act">${actions(view)}</div>
  ${place(view)}${usage(view)}${body}
  ${
    entry.asks
      ? title("Что сказать агенту") +
        rows(
          entry.asks.map((a) => ({
            title: withoutPersonalLinks(a.say),
            text: a.result,
          })),
          { ask: true },
        )
      : ""
  }
  ${audience(entry)}
  ${install(view)}${terms(entry)}${handover(view)}`,
    entry.kind === "system"
      ? {
          id: bundle.id,
          version: bundle.version,
          components: chosen(view).choice.components,
        }
      : members.length
        ? {
            id: bundle.id,
            version: bundle.version,
            components: [entry.id, ...members],
          }
        : undefined,
  );
}

/** A required part without a card: its address and its bookmark still open it. */
export function servicePage(
  bundle: Shelf,
  tool: Tool,
  back: ToolView["back"],
  note: string,
) {
  const system = systemOf(bundle);
  const part = system && bundle.components.find((c) => c.id === system.id);
  return article(
    tool,
    `${toolHeading(tool, back, note)}<p class="rs-lead">${prose(tool.summary)}</p>
  <div class="tl-act">${archive("Скачать")}</div>
  ${part ? `<p class="tl-p">Отдельно ставить не нужно: это приходит вместе с другими инструментами. <a class="link" href="${h(setRoute(bundle, part.id))}" data-tool>${h(part.title)}</a></p>` : ""}`,
  );
}

/** The address of what is gone explains the change and names the nearest. It gives no files. */
export function retiredPage(
  bundle: Shelf,
  tool: Tool,
  tools: Map<string, Tool>,
  back: ToolView["back"],
  note: string,
) {
  const page = bundle.showcase.retired!.find((r) =>
    tool.href.endsWith("/" + r.id),
  )!;
  const whole = systemOf(bundle);
  const parts = (page.parts ?? []).flatMap((key) => {
    const part = bundle.collections?.find((c) => c.id === key);
    const own = whole?.parts.find((p) => p.collectionId === key);
    return part && whole
      ? [
          {
            title: part.title,
            summary: part.purpose,
            label: "Часть системы",
            href: partRoute(bundle, whole.id, key),
            icon: entryIcon(bundle, "service", own?.icon),
          },
        ]
      : [];
  });
  const options = [
    ...(page.components ?? []).map((key) => tools.get(key)!),
    ...parts,
  ];
  // Only an existing bookmark is left to remove.
  return article(
    tool,
    `${toolHeading(tool, back, note, true)}<p class="rs-lead">${prose(page.text)}</p>${title("Что открыть вместо")}${toolGrid(options, { kinds: true })}`,
  );
}
