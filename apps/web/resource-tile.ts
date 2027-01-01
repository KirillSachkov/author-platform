import { agentGuidance } from "../../packages/contracts/agent-guidance.js";
import { withoutPersonalLinks } from "./delivery-text.js";
import {
  resourceInfo,
  type PublishedResource,
} from "../../packages/contracts/resources.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

export function bookmark(title: string, saved?: boolean, removeOnly = false) {
  return saved === undefined || (removeOnly && !saved)
    ? ""
    : `<button type="button" class="rs-mark"${removeOnly ? " data-remove-only" : ""} data-rs="save" aria-pressed="${saved}" aria-label="${saved ? "Убрать из закладок" : "В закладки"} · ${h(title)}">${icon("mark", 18)}</button>`;
}

export function resourceBundle(
  placements: { resource: PublishedResource; note: string }[],
) {
  if (placements.length < 2) return "";
  const text = [
    agentGuidance,
    "Справочные материалы",
    ...placements.map(({ resource, note }, index) =>
      [
        `## ${index + 1}. ${resource.title} · ${resource.type}`,
        "Когда применять – " + note,
        resourceInfo(resource),
      ].join("\n\n"),
    ),
  ].join("\n\n");
  return `<section class="rs-bundle"><button type="button" class="btn btn-acc" data-copy-resources>Всё для агента</button><small>Пояснения и инструкции ко всем инструментам материала</small><textarea hidden readonly rows="10" aria-label="Все инструкции" data-resource-bundle>${h(withoutPersonalLinks(text))}</textarea></section>`;
}
