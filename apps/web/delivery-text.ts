import { withoutPersonalLinks } from "../../packages/contracts/personal-urls.js";
import type { Draft } from "../../packages/contracts/materials.js";

export { withoutPersonalLinks };

// The text a reader hands to an agent. Personal and signed links stay out of it.
export function deliveryText(material: Draft) {
  return withoutPersonalLinks(
    [
      "# " + material.title,
      ...material.blocks.map(({ body }) => {
        const text = body.text;
        if (body.kind === "diagram") return "~~~~\n" + text + "\n~~~~";
        if (body.kind === "interactive") return text + "\n\n" + body.answer;
        if (body.kind === "text") {
          if (body.style === "heading" || body.style === "step")
            return "## " + text;
          if (body.style === "quote") return text.replace(/^/gm, "> ");
        }
        return text;
      }),
    ].join("\n\n"),
  );
}
