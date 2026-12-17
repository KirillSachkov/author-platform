import { messageText } from "./communications.js";
import {
  formatTelegram,
  styles,
  telegramLink,
  telegramText,
  type TelegramStyle,
} from "./telegram-format.js";

export type TextRun = { text: string; style?: TelegramStyle; url?: string };
export type MessageText = { text: string; format?: "rich" | undefined };

function append(runs: TextRun[], run: TextRun) {
  if (!run.text) return;
  const prior = runs.at(-1);
  if (prior && prior.style === run.style && prior.url === run.url)
    prior.text += run.text;
  else runs.push({ ...run });
}

// The wire representation stays readable by existing bot and MCP clients.
// Editing always uses visible UTF-16 offsets and never HTML.
export function splitMessage(message: MessageText): TextRun[] {
  if (!message.format) return [{ text: message.text }];
  const parsed = formatTelegram(message.text);
  if (!parsed) throw Error("Проверь оформление сохранённого сообщения.");
  let start = 0;
  const runs: TextRun[] = [];
  const tags = Object.keys(styles) as TelegramStyle[];
  for (const entity of parsed.entities) {
    append(runs, { text: parsed.text.slice(start, entity.offset) });
    const style = tags.find((tag) => styles[tag] === entity.type)!;
    start = entity.offset + entity.length;
    append(runs, {
      text: parsed.text.slice(entity.offset, start),
      style,
      ...(entity.url ? { url: entity.url } : {}),
    });
  }
  append(runs, { text: parsed.text.slice(start) });
  return runs;
}

const escape = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function compose(input: TextRun[]): MessageText | null {
  const runs: TextRun[] = [];
  for (const run of input) append(runs, run);
  const text = runs.map((run) => run.text).join("");
  const plain = messageText.safeParse(text);
  if (!plain.success) return null;
  if (!runs.some((run) => run.style)) return { text: plain.data };
  let wire = "";
  for (const run of runs) {
    const { style, url } = run;
    const content = escape(run.text);
    if (!style || !run.text.trim()) {
      wire += content;
      continue;
    }
    if ((style === "a") !== !!url || (url && !telegramLink(url))) return null;
    const href = url ? ' href="' + escape(url) + '"' : "";
    wire += "<" + style + href + ">" + content + "</" + style + ">";
  }
  const normalized = messageText.safeParse(wire);
  if (!normalized.success || formatTelegram(wire)?.text !== text) return null;
  return { text: normalized.data, format: "rich" };
}

export function mark(
  input: TextRun[],
  start: number,
  end: number,
  style: TelegramStyle | null,
  url?: string,
): TextRun[] | null {
  const text = input.map((r) => r.text).join("");
  const selected = text.slice(start, end);
  if (
    start < 0 ||
    end > text.length ||
    start >= end ||
    !selected.trim() ||
    !telegramText(selected)
  )
    return null;
  if ((style === "a") !== !!url || (url && !telegramLink(url))) return null;
  const result: TextRun[] = [];
  let offset = 0;
  for (const run of input) {
    const last = offset + run.text.length;
    if (last <= start || offset >= end) append(result, run);
    else {
      const from = Math.max(start - offset, 0);
      const to = Math.min(end - offset, run.text.length);
      append(result, { ...run, text: run.text.slice(0, from) });
      append(result, {
        text: run.text.slice(from, to),
        ...(style ? { style } : {}),
        ...(url ? { url } : {}),
      });
      append(result, { ...run, text: run.text.slice(to) });
    }
    offset = last;
  }
  return compose(result) ? result : null;
}
