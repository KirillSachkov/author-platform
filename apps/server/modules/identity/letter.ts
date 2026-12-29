export interface LetterLink {
  label: string;
  url: string;
}
/** A string is a paragraph. Every value is plain text: the letter escapes it. */
export type LetterPart =
  | string
  | { code: string }
  | { button: LetterLink }
  /** `main`: the action of the whole letter is this step. */
  | { steps: { text: string; link: LetterLink; main?: boolean }[] }
  | { links: LetterLink[] }
  | { note: string };
export interface Letter {
  /** The heading of the letter too. */
  subject: string;
  parts: LetterPart[];
}

const printed = ({ label, url }: LetterLink) => `${label}: ${url}`;
function plain(part: LetterPart): string {
  if (typeof part === "string") return part;
  if ("code" in part) return "Код: " + part.code;
  if ("button" in part) return printed(part.button);
  if ("steps" in part)
    return part.steps
      .map(({ text, link }, index) => `${index + 1}. ${text}\n${printed(link)}`)
      .join("\n");
  if ("links" in part) return part.links.map(printed).join("\n");
  return part.note;
}
/** The same letter for a mail client without HTML. */
export const letterText = ({ subject, parts }: Letter) =>
  [subject, ...parts.map(plain)].join("\n\n");

const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const lines = (value: string) => escape(value).replaceAll("\n", "<br>");

// The colours of the site, `apps/web/assets/mist.css`. Many mail clients drop the
// style element, so the light theme stands in the attributes.
const font =
  "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const anchor = ({ label, url }: LetterLink) =>
  `<a class="accent" href="${escape(url)}" style="color:#ae390d;font-weight:600;text-decoration:underline">${escape(label)}</a>`;
const button = ({ label, url }: LetterLink, margin: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:${margin}"><tr><td class="button" bgcolor="#242622" style="background:#242622;border-radius:16px"><a href="${escape(url)}" style="display:inline-block;padding:14px 26px;font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${escape(label)}</a></td></tr></table>`;
const paragraph = (html: string) =>
  `<p style="margin:0 0 20px;font-size:16px;line-height:1.55">${html}</p>`;

function block(part: LetterPart): string {
  if (typeof part === "string") return paragraph(lines(part));
  if ("code" in part)
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px"><tr><td class="code" align="center" style="padding:22px 8px;background:#f4f4f3;border-radius:16px"><strong style="font-family:ui-monospace,Menlo,Consolas,monospace;font-size:36px;line-height:44px;font-weight:700;letter-spacing:6px;white-space:nowrap;-webkit-user-select:all;user-select:all">${escape(part.code)}</strong></td></tr></table>`;
  if ("button" in part) return button(part.button, "4px 0 24px");
  if ("steps" in part)
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${part.steps
      .map(
        ({ text, link, main }, index) =>
          `<tr><td width="28" valign="top" style="padding:0 0 18px;font-size:16px;line-height:1.55;font-weight:700">${index + 1}.</td><td valign="top" style="padding:0 0 18px;font-size:16px;line-height:1.55">${lines(text)}${main ? button(link, "10px 0 0") : "<br>" + anchor(link)}</td></tr>`,
      )
      .join("")}</table>`;
  if ("links" in part) return paragraph(part.links.map(anchor).join("<br>"));
  return `<p class="quiet" style="margin:0 0 20px;font-size:14px;line-height:1.5;color:#62645f">${lines(part.note)}</p>`;
}

export function letterHtml(letter: Letter) {
  const { subject, parts } = letter;
  // The line that the list of letters and a notification show after the subject.
  const preview = parts
    .filter((part) => typeof part === "string" || "code" in part)
    .map(plain)
    .join(" ")
    .replace(/\s+/g, " ")
    .slice(0, 140)
    // Half of an emoji cannot be sent.
    .replace(/[\uD800-\uDBFF]$/, "");
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><meta name="format-detection" content="telephone=no"><title>${escape(subject)}</title><style>
@media (prefers-color-scheme:dark){
.page{background:#18191c!important}.card{background:#26272b!important;color:#fafafa!important}
.quiet{color:#bcbec4!important}.code{background:#18191c!important}.accent{color:#ffab83!important}
.button{background:#fafafa!important}.button a{color:#18191c!important}}
</style></head>
<body class="page" style="margin:0;padding:0;background:#f4f4f3"><div style="display:none;max-height:0;overflow:hidden">${escape(preview)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f3" style="background:#f4f4f3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px"><tr><td class="card" align="left" style="padding:32px 24px 12px;background:#ffffff;border-radius:20px;color:#20211f;${font}word-break:break-word">
<p class="quiet" style="margin:0 0 20px;font-size:14px;line-height:20px;font-weight:600;color:#62645f">Авторская платформа</p>
<h1 style="margin:0 0 20px;font-size:26px;line-height:1.25;font-weight:700;text-wrap:balance">${escape(subject)}</h1>
${parts.map(block).join("\n")}
</td></tr></table>
</td></tr></table></body></html>`;
}
