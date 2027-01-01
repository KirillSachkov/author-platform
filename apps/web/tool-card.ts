import type { PublishedResource } from "../../packages/contracts/resources.js";
import { escapeHtml as h } from "./html.js";
import { bookmark } from "./resource-tile.js";
import { resourceTool, type Tool } from "./tools.js";

type Card = Pick<Tool, "title" | "summary" | "href" | "icon" | "label"> & {
  saved?: boolean | undefined;
  target?: Tool["target"];
  resource?: string;
  retired?: boolean;
};
export function toolCard(tool: Card, { kinds = false, note = "" } = {}) {
  const { target, resource } = tool;
  const key = target
    ? ` data-resource="${target.id}" data-target="${h(JSON.stringify(target))}"`
    : resource
      ? ` data-resource="${resource}"`
      : "";
  return `<article class="rs-card tl-card"${key}><div class="rs-head">${tool.icon(40)}<div><h3><a href="${h(tool.href)}">${h(tool.title)}</a></h3>${kinds ? `<small>${h(tool.label)}</small>` : ""}</div>${key ? bookmark(tool.title, tool.saved, tool.retired) : ""}</div>${note ? `<p class="rs-note">${h(note)}</p>` : ""}<p>${h(tool.summary)}</p></article>`;
}
export const toolGrid = (tools: Card[], options?: { kinds?: boolean }) =>
  `<div class="rs-grid tl-grid">${tools.map((t) => toolCard(t, options)).join("")}</div>`;
/** A resource inside a lesson, with the words of the author about this place. */
export const lessonCard = (r: PublishedResource, href: string, note: string) =>
  toolCard(
    { ...resourceTool(r), href, saved: undefined },
    { kinds: true, note },
  );
