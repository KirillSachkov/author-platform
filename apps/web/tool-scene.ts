import type {
  Flow,
  Scene,
  SceneBlock,
} from "../../packages/contracts/showcase.js";
import { escapeHtml as h } from "./html.js";
import { performerIcon, personIcon } from "./tool-icons.js";

/** Plain text of an edition with its `names of files` set apart. */
export const prose = (text: string) =>
  h(text).replace(/`([^`]+)`/g, "<code>$1</code>");

// The pictures and the diagrams of the section. An edition chooses a block and
// gives its words, all markup is written here.
const states = {
  ok: "M3.5 8.500l3 3 6-7",
  bad: "M4.5 4.500l7 7M11.500 4.500l-7 7",
  wait: "M8 4.500V8l2.300 1.500M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z",
};
const spoken = {
  ok: "готово",
  bad: "не сделано",
  wait: "ждёт",
  on: "выбрано",
  off: "не подходит",
};
const unseen = (text: string) => `<span class="visually-hidden">${text}</span>`;
const state = (d: string) =>
  `<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
function draw(block: SceneBlock): string {
  switch (block.type) {
    case "say":
      return `<p class="sc-say">${h(block.text)}</p>`;
    case "list":
      return `<ul class="sc-l">${block.rows
        .map(({ text, state: mark, note }, index) => {
          const sign =
            mark === "ok" || mark === "bad" || mark === "wait"
              ? state(states[mark])
              : `<i aria-hidden="true">${mark === "number" ? index + 1 : ""}</i>`;
          const said = mark && mark !== "number" && !note ? spoken[mark] : "";
          return `<li class="sc-${mark ?? "no"}">${sign}<span>${h(text)}${said ? unseen(", " + said) : ""}</span>${note ? `<small>${h(note)}</small>` : ""}</li>`;
        })
        .join("")}</ul>`;
    case "doc":
      return `<div class="sc-d"><b>${h(block.name)}</b>${block.lines.map(({ text, mark }) => `<p${mark ? ` class="sc-${mark}"` : ""}>${mark === "del" ? `<del>${h(text)}</del>` : h(text)}</p>`).join("")}</div>`;
    case "code":
      return `<div class="sc-c">${block.lines
        .map(({ text, mark }) => {
          const lead = { add: "+ ", del: "- ", ok: "✓ ", bad: "✗ ", hl: "" };
          return `<p${mark ? ` class="sc-${mark}"` : ""}>${mark ? lead[mark] : ""}${h(text)}</p>`;
        })
        .join("")}</div>`;
    case "chat":
      return `<div class="sc-ch">${block.messages.map(({ from, text }) => `<p class="${from === "me" ? "sc-me" : ""}">${unseen(from === "me" ? "Ты: " : "Агент: ")}${h(text)}</p>`).join("")}</div>`;
    case "win":
      return `<div class="sc-w"><u aria-hidden="true"><i></i><i></i><i></i></u><div>${block.parts
        .map(({ as, text, tag }) => {
          const note = tag ? `<small>${h(tag)}</small>` : "";
          const cls = { title: "", button: "sc-b", field: "sc-f" }[as];
          return as === "title"
            ? `<b>${h(text)}${note}</b>`
            : `<span class="${cls}">${h(text)}${note}</span>`;
        })
        .join("")}</div></div>`;
    case "vars":
      return `<div class="sc-v" role="img" aria-label="Три варианта, выбран второй"><div><i></i><i></i><i></i></div><div class="on"><em></em><i></i><i></i></div><div><i></i><em></em></div></div>`;
    case "graph":
      return `<div class="sc-g"><svg viewBox="0 0 220 120" role="img" aria-label="Связанные записи"><g stroke="currentColor" stroke-width="2"><path d="M110 60L50 28M110 60l62-30M110 60L60 98M110 60l56 36M50 28l122 2"/></g><g fill="var(--card)" stroke="currentColor" stroke-width="2"><circle cx="50" cy="28" r="10"/><circle cx="172" cy="30" r="10"/><circle cx="60" cy="98" r="10"/><circle cx="166" cy="96" r="10"/></g><circle cx="110" cy="60" r="15" fill="var(--acct)"/></svg></div>`;
  }
}
/** What was, the tool, what came out. */
export function sceneView(scene: Scene | undefined, icon: string) {
  if (!scene) return "";
  const side = ({ caption, block }: Scene["before"]) =>
    `<small>${h(caption)}</small>${draw(block)}`;
  const tip = `<svg class="sc-tip" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 2l5 5-5 5"/></svg>`;
  return `<figure class="tl-scw"><div class="tl-sc">${side(scene.before)}<span class="sc-m" aria-hidden="true">${icon}${tip}</span>${side(scene.after)}</div></figure>`;
}

export interface Node {
  id: string;
  label: string;
  /** The kind stands under the name before anything is pressed. */
  kind: string;
  icon: (size: number) => string;
  /** This page with the node open. */
  href: string;
  /** The contents that open under the diagram. */
  pane: string;
}
// A node is a link to the same page with itself open, so the diagram is read
// and walked with the keyboard even without a script.
const link = (node: Node, current: string, cls: string, inner: string) =>
  `<a class="${cls}" href="${h(node.href)}" data-node="${node.id}" aria-controls="tl-pane"${node.id === current ? ' aria-current="true"' : ""}>${inner}</a>`;
const caption = (node: Node) =>
  `<span>${h(node.label)}</span><small>${h(node.kind)}</small>`;
const box = (node: Node, current: string) =>
  link(node, current, "tl-nd", node.icon(44) + caption(node));

// No component can have such an id.
export const startNode = "_start";
export const finishNode = "_finish";
export const performerNode = (index: number) => "_" + index;
/** The ids of the chain in the order of the work. */
export const chainOf = (flow: Flow) => [
  ...(flow.lead ? [flow.lead] : []),
  ...flow.steps.flatMap((s) => ("componentId" in s ? [s.componentId] : [])),
];
type Place = Pick<Node, "id" | "href" | "pane">;
export const person = (place: Place): Node => ({
  ...place,
  label: "ты",
  kind: "человек",
  icon: personIcon,
});
export const performer = (place: Place): Node => ({
  ...place,
  label: "исполнитель",
  kind: "отдельный агент",
  icon: performerIcon,
});
function panes(nodes: Node[], current: string) {
  return `<div class="tl-pane" id="tl-pane" aria-live="polite">${nodes.map((n) => `<div data-pane="${n.id}"${n.id === current ? "" : " hidden"}>${n.pane}</div>`).join("")}</div>`;
}
/** The frame is the skill that leads the work, inside are its steps with their helpers. */
export function flowView(flow: Flow, nodes: Map<string, Node>, chosen: string) {
  const first = chainOf(flow)[0] ?? performerNode(0);
  const current = nodes.has(chosen) ? chosen : first;
  const node = (id: string) => nodes.get(id)!;
  const lead = flow.lead && node(flow.lead);
  const steps = flow.steps.map((step, index) => {
    const id = "componentId" in step ? step.componentId : performerNode(index);
    const helpers = (step.helpers ?? []).map(node);
    return `<li class="tl-cell${helpers.length ? " tl-has" : ""}">${box(node(id), current)}${
      helpers.length
        ? `<ul class="tl-subs" aria-label="Кого вызывает ${h(node(id).label)}">${helpers.map((n) => `<li>${link(n, current, "tl-sub", n.icon(22) + caption(n))}</li>`).join("")}</ul>`
        : ""
    }</li>`;
  });
  return `<section class="tl-box tl-fbox" id="scheme" aria-label="Схема" data-scheme-nodes><div class="tl-flow">${box(node(startNode), current)}<div class="tl-frame">${
    lead
      ? link(
          lead,
          current,
          "tl-lead",
          `${lead.icon(32)}<b>${h(lead.label)}</b><span>${h(lead.kind)}, ведёт работу по шагам</span>`,
        )
      : ""
  }<ol class="tl-line" data-min="${lead ? 112 : 104}">${steps.join("")}</ol></div>${box(node(finishNode), current)}</div>${panes([...nodes.values()], current)}</section>`;
}
export interface Part {
  id: string;
  title: string;
  purpose: string;
  icon: (size: number) => string;
  tools: {
    title: string;
    label: string;
    summary: string;
    href: string;
    icon: (size: number) => string;
  }[];
}
/** All the parts of the system at once, each with what is inside. */
export function partsView(parts: Part[]) {
  return `<ul class="tl-whole" id="scheme">${parts
    .map(
      (part) =>
        `<li class="tl-box" id="part-${part.id}"><div class="tl-ph">${part.icon(38)}<h3>${h(part.title)}</h3></div><p>${prose(part.purpose)}</p><ul>${part.tools.map((t) => `<li><a href="${h(t.href)}" data-tool>${t.icon(32)}<span><b>${h(t.title)} <small>${h(t.label)}</small></b><span>${h(t.summary)}</span></span></a></li>`).join("")}</ul></li>`,
    )
    .join("")}</ul>`;
}
