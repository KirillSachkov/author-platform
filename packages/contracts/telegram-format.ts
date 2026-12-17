// An explicit subset, never interpreted as HTML by the browser or Telegram.
const styles = {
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
export function formatTelegram(source: string) {
  const entities: Entity[] = [];
  let text = "";
  let cursor = 0;
  for (const match of source.matchAll(
    /<(b|i|u|s|code|pre|blockquote|spoiler|a)(?: href="([^"<>\s]+)")?>([^<]*)<\/\1>/gu,
  )) {
    const before = source.slice(cursor, match.index);
    if (before.includes("<") || entities.length >= 100) return null;
    text += literal(before);
    const tag = match[1] as keyof typeof styles;
    const url = match[2];
    if ((tag === "a") !== Boolean(url)) return null;
    if (url) {
      if (!/^https:\/\//i.test(url) || !URL.canParse(url)) return null;
      const parsed = new URL(url);
      if (parsed.username || parsed.password) return null;
    }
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
