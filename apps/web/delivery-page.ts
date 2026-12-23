import { moduleScript, styleLink } from "./assets.js";
import type { Draft } from "../../packages/contracts/materials.js";
import { escapeHtml as h } from "./html.js";
import { lessonContent } from "./materials-page.js";

function markdown(material: Draft) {
  return [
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
  ]
    .join("\n\n")
    .replace(/(?:https?:\/\/|\/)[^\s)<>]+/gi, (link) => {
      try {
        const url = new URL(link, "https://local.invalid");
        if (
          url.username ||
          url.password ||
          /^(?:\/account|\/auth|\/orders|\/checkout|\/workshop)(?:\/|$)/i.test(
            url.pathname,
          )
        )
          return "";
        for (const key of url.searchParams.keys()) {
          if (
            /delivery|token|key|signature|secret|credential|session|auth|password|recipient|^sig$|^start$/i.test(
              key,
            )
          )
            return "";
        }
        if (/(?:token|secret|key|delivery|signature)=/i.test(url.hash))
          return "";
        return link;
      } catch {
        return "";
      }
    });
}

export function deliveryPage(
  material?: Draft,
  sizes?: Record<string, number | null>,
) {
  const title = h(material?.title ?? "Ссылка недоступна");
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>${styleLink("/cabinet.css")}<body><main class="lwrap" style="max-width:760px;margin:auto;padding:20px;overflow-wrap:anywhere"><article class="lpad"><h1 class="h1">${title}</h1>${
    material
      ? `
 <div style="display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin:20px 0"><button class="btn btn-pri" id="copy">Скопировать для агента</button><button class="btn" id="share" hidden>Поделиться</button><a class="link" href="/courses/library?filter=received">Мои материалы</a></div>
 <output aria-live="polite"></output><textarea hidden readonly rows="10" style="width:100%;background:#fff;color:#171717;padding:12px;font-size:16px" aria-label="Текст для агента">${h(markdown(material))}</textarea>
 <div class="prose">${lessonContent(material, "/api/v1/lessons", undefined, sizes, "delivery")}</div>
 ${moduleScript("/delivery.js")}${moduleScript("/learning.js")}`
      : "<p>Запроси материал снова в Telegram по ссылке под роликом.</p>"
  }</article></main></body></html>`;
}
