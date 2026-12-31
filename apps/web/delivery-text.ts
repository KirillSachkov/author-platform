import type { Draft } from "../../packages/contracts/materials.js";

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
export function withoutPersonalLinks(text: string) {
  return text.replace(/(?:https?:\/\/|\/)[^\s)<>]+/gi, (link) => {
    try {
      const url = new URL(link, "https://local.invalid");
      if (
        url.username ||
        url.password ||
        /^(?:\/account|\/auth|\/orders|\/checkout)(?:\/|$)/i.test(url.pathname)
      )
        return "";
      // Hash-based routes can carry the same private parameters as the query.
      if (/(?:token|secret|key|delivery|signature)=/i.test(url.hash)) return "";
      const fragment = new URLSearchParams(
        url.hash
          .slice(1)
          .split(/[?;&]/)
          .filter((part) => part.includes("="))
          .join("&"),
      );
      for (const key of [...url.searchParams.keys(), ...fragment.keys()]) {
        if (
          /delivery|token|key|signature|secret|credential|session|auth|password|recipient|^sig$|^start$/i.test(
            key,
          )
        )
          return "";
      }
      return link;
    } catch {
      // Preserve source comments such as // and //#region. Fail closed
      // for malformed addresses that could still carry credentials.
      return link.startsWith("//") && !/[?@=]/.test(link) ? link : "";
    }
  });
}
