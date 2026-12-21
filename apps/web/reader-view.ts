import { readerPath } from "./reader-path.js";
import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  isCourseView,
  readerView,
  viewCookie,
  type ReaderView,
} from "../../packages/contracts/reader-view.js";
import { escapeHtml as h } from "./html.js";
import { readerPreview } from "./reader-preview.js";

const context = new AsyncLocalStorage<{ view: ReaderView; owner: Cabinet }>();
export const inspection = () => context.getStore();

export async function inspectPage(
  req: IncomingMessage,
  res: ServerResponse,
  load: (cookie: string | undefined) => Promise<Cabinet | null>,
  render: () => void,
) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const view = readerView.safeParse(url.searchParams.get("viewAs"));
  if (!readerPreview || req.method !== "GET" || !readerPath(url.pathname)) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader("Cache-Control", "private, no-store");
  if (!view.success) {
    res.writeHead(400).end();
    return;
  }
  const owner = await load(req.headers.cookie);
  if (!owner?.author) {
    res.writeHead(403).end();
    return;
  }
  if (
    isCourseView(view.data) &&
    !owner.courses.some((c) => c.id === view.data)
  ) {
    res.writeHead(404).end();
    return;
  }
  for (const key of [
    "viewAs",
    "edit",
    "preview",
    "delivery",
    "returnTo",
    "author",
  ])
    url.searchParams.delete(key);
  req.url = url.pathname + url.search;
  if (view.data === "guest") delete req.headers.cookie;
  else
    req.headers.cookie = [
      ...(req.headers.cookie ?? "")
        .split(";")
        .map((c) => c.trim())
        .filter(
          (c) =>
            c &&
            !c.startsWith(viewCookie + "=") &&
            !c.startsWith("publication_") &&
            !c.startsWith("welcome_seen=") &&
            !c.startsWith("hidden_news="),
        ),
      viewCookie + "=" + view.data,
    ].join("; ");
  context.run({ view: view.data, owner }, render);
}

export function viewSwitch(cabinet: Cabinet | null | undefined) {
  const active = inspection();
  const owner = active?.owner ?? cabinet;
  if (!readerPreview || !owner?.author) return "";
  const options = [
    ["guest", "Гость"],
    ["registered", "Без покупок"],
    ...owner.courses.map((c) => [c.id, "Покупатель · " + c.title]),
    ["member", "Участник клуба"],
  ] as const;
  const label = options.find(([key]) => key === active?.view)?.[1];
  const note =
    active?.view === "member"
      ? "Только просмотр. Знакомство и чат скрыты в этом режиме."
      : "Только просмотр";
  return `<details class="reader-switch" data-view-switch="${active?.view ?? ""}"><summary>${label ? "Просмотр · " + h(label) : "Смотреть как"}</summary><div>${active ? `<a href="/" data-view-choice="">Вернуться к автору</a><small>${note}</small>` : ""}${options.map(([key, title]) => `<a href="/?viewAs=${key}" data-view-choice="${key}" ${key === active?.view ? 'aria-current="true"' : ""}>${h(title)}</a>`).join("")}</div></details>`;
}
