import { icon } from "./graphics.js";

// A single message of the sign-in screens: what is happening and what to do.
export interface StatusScreen {
  id: string;
  ring?: "spin" | "bad" | "mutr" | "okr" | "";
  mark: string;
  title: string;
  titleId?: string;
  text?: string;
  actions: string;
  hidden?: boolean;
}
const drawn = (inner: string, size = 34, cls = "i") =>
  `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
const telegramPath =
  '<path d="M21.5 4.2L2.9 11.4c-1.3.5-1.3 1.2-.2 1.6l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.4l2.3-2.2 4.7 3.5c.9.5 1.5.2 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.4-1.6z"></path>';
export const marks = {
  telegram: drawn(telegramPath, 32, "if"),
  telegramSmall: drawn(telegramPath, 18, "if"),
  mail: drawn(
    '<rect x="3" y="5" width="18" height="14" rx="2.5"></rect><path d="M3.5 7l8.5 6 8.5-6"></path>',
  ),
  offline: drawn(
    '<path d="M4 4l16 16M5 12.5a10 10 0 0 1 4-2.4M19 12.5a10 10 0 0 0-5-2.6M8.5 16a5 5 0 0 1 6 -.6M12 19.5h.01"></path>',
  ),
  device: drawn(
    '<rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M8 20h8M12 16v4"></path>',
  ),
  done: drawn('<path d="M5 12.5l4.5 4.5L19 7.5"></path>'),
  clock: icon("clock", 34),
  lock: icon("lock", 34),
};
export function statusScreen(screen: StatusScreen) {
  const { id, ring = "", hidden = true } = screen;
  return `<section id="${id}" class="statw"${hidden ? " hidden" : ""}><div class="hdr"><a class="logo" href="/" aria-label="На главную">sachkov<span>.dev</span></a></div><button type="button" class="abk" data-leave aria-label="Назад">${icon("arrow", 22)}</button><div class="apad center cardw"><span class="pring${ring ? " " + ring : ""}" style="align-self: center">${screen.mark}</span><h1 class="h1" style="text-align: center" tabindex="-1"${screen.titleId ? ` id="${screen.titleId}"` : ""}>${screen.title}</h1>${screen.text ?? ""}${screen.actions}</div></section>`;
}
export const statusText = (text: string, attributes = "") =>
  `<p class="psub" style="text-align: center; align-self: center"${attributes ? " " + attributes : ""}>${text}</p>`;
