import { withoutPersonalLinks } from "./delivery-text.js";
import type { ResourceDraft } from "../../packages/contracts/resources.js";
import { escapeHtml as h } from "./html.js";
import { legacyRepository } from "./resource-links.js";

type Overview = NonNullable<ResourceDraft["overview"]>;

export function diagram({ kind, nodes, caption }: Overview["diagram"]) {
  const shape = { flow: "Последовательность", hub: "Связи", layers: "Уровни" }[
    kind
  ];
  return `<figure class="rs-diagram"><ol class="rs-${kind}" aria-label="${shape}">${nodes.map((node) => `<li>${h(node)}</li>`).join("")}</ol><figcaption>${h(caption)}</figcaption></figure>`;
}

export function previewOverview(overview?: Overview) {
  return overview
    ? `<p>${h(overview.summary)}</p>${diagram(overview.diagram)}${actions(overview)}`
    : "";
}

export function actions(overview?: Overview, original?: ResourceDraft) {
  const originalUrl =
    original?.url && withoutPersonalLinks(original.url) === original.url
      ? original.url
      : undefined;
  const repo = original && legacyRepository(original);
  const repository = overview?.repository ?? (repo ? originalUrl : undefined);
  const website = overview?.website ?? (!repo ? originalUrl : undefined);
  const links = new Map<string, string>();
  if (repository) links.set(repository, "Репозиторий");
  if (website && !links.has(website)) links.set(website, "Сайт");
  if (originalUrl && !links.has(originalUrl))
    links.set(originalUrl, "Источник");
  const controls = [...links].map(
    ([url, label]) =>
      `<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${label} <span aria-hidden="true">↗</span></a>`,
  );
  if (originalUrl)
    controls.push(
      `<button data-rs="link">Только ссылку</button><span hidden data-link>${h(originalUrl)}</span>`,
    );
  return controls.length
    ? `<div class="rs-actions">${controls.join("")}</div>`
    : "";
}
