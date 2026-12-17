// An explicit subset, never interpreted as HTML by the browser or Telegram.
export const styles = {
  b: "bold",
  i: "italic",
  u: "underline",
  s: "strikethrough",
  code: "code",
  pre: "pre",
  blockquote: "blockquote",
  spoiler: "spoiler",
  a: "text_link",
} as const;
export type TelegramStyle = keyof typeof styles;
function style(tag: string): tag is TelegramStyle {
  return Object.hasOwn(styles, tag);
}
type Entity = {
  type: (typeof styles)[keyof typeof styles];
  offset: number;
  length: number;
  url?: string;
};

function literal(s: string) {
  return s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}
// PostgreSQL JSONB and Telegram must both accept the same Unicode string.
export function telegramText(value: string) {
  return !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value);
}

// Treat the link editor value as one address, before adding any markup.
export function telegramLink(url: string) {
  if (
    !telegramText(url) ||
    !/^https:\/\//i.test(url) ||
    /["<>\\\s\p{Cc}]/u.test(url) ||
    !URL.canParse(url)
  )
    return false;
  const parsed = new URL(url);
  if (parsed.username || parsed.password) return false;
  try {
    const path = decodeURIComponent(parsed.pathname);
    if (/\p{Cc}/u.test(decodeURIComponent(url))) return false;
    return (
      parsed.hostname.replace(/\.+$/, "") !== "api.telegram.org" ||
      !/^\/(?:file\/)?bot/i.test(path)
    );
  } catch {
    return false;
  }
}
export function formatTelegram(source: string) {
  // Reject a lone surrogate even when removing tags would join the two halves.
  if (!telegramText(source)) return null;
  const entities: Entity[] = [];
  let text = "";
  let cursor = 0;
  for (const match of source.matchAll(
    /<([a-z]+)(?: href="([^"<>\s]+)")?>([^<]*)<\/\1>/gu,
  )) {
    const before = source.slice(cursor, match.index);
    if (before.includes("<") || entities.length >= 100) return null;
    text += literal(before);
    const tag = match[1]!;
    if (!style(tag)) return null;
    const url = match[2] && literal(match[2]);
    if ((tag === "a") !== Boolean(url)) return null;
    if (url && !telegramLink(url)) return null;
    const span = literal(match[3]!);
    if (!span.trim()) return null;
    // Telegram indexes UTF-16 code units, as does JS String.length.
    entities.push({
      type: styles[tag],
      offset: text.length,
      length: span.trimEnd().length,
      ...(url ? { url } : {}),
    });
    text += span;
    cursor = match.index + match[0].length;
  }
  const tail = source.slice(cursor);
  if (tail.includes("<")) return null;
  text += literal(tail);
  return text.trim() ? { text, entities } : null;
}
