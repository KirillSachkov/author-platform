import { lessonHref, lessonSource } from "./lesson-source.js";
import { linkDirection, startReaderNavigation } from "./cabinet-navigation.js";
import { startClubWindow } from "./club-window-client.js";
import { startToolTrail } from "./tool-trail.js";
import { learningDestination, commerceDestination } from "./entry-route.js";

// The shell can survive navigation between different materials.
function updateGuestEntry() {
  const { pathname, search, hash } = location;
  const destination =
    learningDestination(pathname + search + hash) ??
    learningDestination(pathname + hash) ??
    learningDestination(pathname) ??
    commerceDestination(pathname + search) ??
    commerceDestination(pathname);
  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    "[data-guest-sign-in]",
  ))
    link.href = destination
      ? "/account?returnTo=" + encodeURIComponent(destination)
      : "/account";
}
updateGuestEntry();
window.addEventListener("hashchange", updateGuestEntry);
document.addEventListener("cabinet:visit", updateGuestEntry);

// Interface behaviour shared by every cabinet page: theme, steps, sheets, toasts.
const toastTime = 2600;
const sheetTime = 190;
export function toast(text: string) {
  const host = document.querySelector("[data-toasts]");
  if (!host) return;
  const element = document.createElement("div");
  element.className = "toast";
  element.textContent = text;
  host.replaceChildren(element);
  window.setTimeout(() => element.remove(), toastTime);
}
document.addEventListener("cabinet-toast", (event) =>
  toast((event as CustomEvent<string>).detail),
);
document.addEventListener("cabinet-toast-dismiss", (event) => {
  const active = document.querySelector("[data-toasts] .toast");
  if (active && active.textContent === (event as CustomEvent<string>).detail)
    active.remove();
});

function setTheme(theme: string) {
  document.dispatchEvent(new CustomEvent("cabinet-theme", { detail: theme }));
  markThemes();
}
function markThemes() {
  for (const button of document.querySelectorAll<HTMLElement>(
    "[data-theme-choice]",
  )) {
    const on =
      button.dataset.themeChoice === document.documentElement.dataset.theme;
    button.classList.toggle("on", on);
    button.setAttribute("aria-pressed", String(on));
  }
}
markThemes();
document.addEventListener("cabinet:visit", markThemes);
startReaderNavigation(enter);
startClubWindow();

// Page steps. A tab click has no direction; a deeper step and a return do.
function remember(direction: "fwd" | "bwd" | "") {
  try {
    sessionStorage.setItem("cabinet-direction", direction);
  } catch {
    // Browser storage may be disabled.
  }
}
const view = document.querySelector<HTMLElement>(".view");
function enter(direction: string) {
  if (!view) return;
  view.classList.remove("enA", "fwd", "bwd");
  // A restored page has played this animation already.
  void view.offsetWidth;
  if (direction) view.classList.add(direction);
  view.classList.add("enA");
}
enter(document.documentElement.dataset.enter ?? "");
window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    enter("bwd");
    markThemes();
  }
});
document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest("[data-theme-flip]"))
    setTheme(
      document.documentElement.dataset.scheme === "dark" ? "light" : "dark",
    );
  const choice = target.closest<HTMLElement>("[data-theme-choice]");
  if (choice?.dataset.themeChoice) setTheme(choice.dataset.themeChoice);
  const opener = target.closest<HTMLElement>("[data-open-sheet]");
  if (opener?.dataset.openSheet) openSheet(opener.dataset.openSheet, opener);
  if (target.closest("[data-close-sheet]")) closeSheet();
  const anchor = target.closest<HTMLAnchorElement>("a[href]");
  if (
    !anchor ||
    anchor.closest(".sheet[data-filters]") ||
    event.defaultPrevented ||
    event.button ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    anchor.target ||
    anchor.hasAttribute("download") ||
    anchor.origin !== location.origin ||
    (anchor.pathname === location.pathname &&
      anchor.search === location.search &&
      anchor.hash)
  )
    return;
  remember(linkDirection(anchor));
});

// Sheets open over the page and give focus back to their opener.
let opened: {
  sheet: HTMLElement;
  scrim: HTMLElement;
  opener: HTMLElement;
} | null = null;
let closing = 0;
function openSheet(id: string, opener: HTMLElement) {
  const sheet = document.getElementById(id);
  const scrim = document.querySelector<HTMLElement>(`[data-scrim="${id}"]`);
  if (!sheet || !scrim || opened) return;
  for (const element of [sheet, scrim]) {
    element.classList.remove("out");
    element.hidden = false;
  }
  opened = { sheet, scrim, opener };
  opener.setAttribute("aria-expanded", "true");
  document.documentElement.style.overflow = "hidden";
  for (const part of document.querySelectorAll<HTMLElement>(
    ".ghead,.main,.side,.nav",
  ))
    part.inert = true;
  const block = sheet.querySelector<HTMLElement>("[data-chapters]");
  if (block) {
    const list = block.querySelector<HTMLElement>(
      "[data-chapter]:not([hidden]) .cpl",
    );
    const kept = keptChapter(block.dataset.chapters ?? "");
    if (list && kept) list.scrollTop = kept.top;
    else if (list) seat(list, list.querySelector<HTMLElement>(".here"));
  }
  sheet
    .querySelector<HTMLElement>("button,a,input")
    ?.focus({ preventScroll: true });
}
function closeSheet() {
  if (!opened || closing) return;
  const { sheet, scrim, opener } = opened;
  opener.setAttribute("aria-expanded", "false");
  for (const element of [sheet, scrim]) element.classList.add("out");
  closing = window.setTimeout(() => {
    for (const element of [sheet, scrim]) element.hidden = true;
    closing = 0;
    opened = null;
    document.documentElement.style.overflow = "";
    for (const part of document.querySelectorAll<HTMLElement>(
      ".ghead,.main,.side,.nav",
    ))
      part.inert = false;
    if (
      !opener.getClientRects().length &&
      matchMedia("(min-width: 960px)").matches &&
      sheet.id === "programme-sheet"
    ) {
      document
        .querySelector<HTMLElement>(
          ".side [aria-current=page],.side button,.side a",
        )
        ?.focus({ preventScroll: true });
      return;
    }
    (opener.isConnected
      ? opener
      : document.querySelector<HTMLElement>(`[data-open-sheet="${sheet.id}"]`)
    )?.focus({ preventScroll: true });
  }, sheetTime);
}
matchMedia("(min-width: 960px)").addEventListener("change", ({ matches }) => {
  if (matches && opened && opened.sheet.id === "programme-sheet") closeSheet();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  // The list of modules closes before the sheet around it.
  const block = (opened?.sheet ?? document).querySelector<HTMLElement>(
    "[data-chapters]:has([data-chapter-toggle][aria-expanded=true])",
  );
  if (block) pickChapter(block, false);
  else closeSheet();
});

// The modules of a lesson's programme. The choice of a module takes the place of its lessons.
// In a low window the whole sidebar scrolls instead of the list, under the chapter's name.
function scroller(list: HTMLElement) {
  for (let box: HTMLElement | null = list; box; box = box.parentElement)
    if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box;
  return list;
}
function seat(list: HTMLElement | null, row: HTMLElement | null | undefined) {
  if (!list || !row) return;
  const view = scroller(list);
  const box = view.getBoundingClientRect();
  const top =
    box.top + (parseFloat(getComputedStyle(view).scrollPaddingTop) || 0);
  const at = row.getBoundingClientRect();
  if (at.top < top || at.bottom > box.bottom)
    view.scrollTop += (at.top + at.bottom - top - box.bottom) / 2;
}
function name(block: HTMLElement, place = "", title = "") {
  const at = block.querySelector("[data-chapter-place]");
  const head = block.querySelector<HTMLElement>("[data-chapter-title]");
  if (at) at.textContent = place;
  if (!head) return;
  head.textContent = title;
  head.title = title;
}
function pickChapter(block: HTMLElement, choosing: boolean) {
  const toggle = block.querySelector<HTMLElement>("[data-chapter-toggle]");
  const pick = block.querySelector<HTMLElement>(".cppick");
  if (!toggle || !pick) return;
  if (choosing) {
    toggle.setAttribute("aria-expanded", "true");
    toggle.querySelector(".chev")?.classList.add("open");
    for (const part of block.querySelectorAll<HTMLElement>("[data-chapter]"))
      part.hidden = true;
    pick.hidden = false;
    scroller(pick).scrollTop = 0;
    name(block, pick.dataset.place, pick.dataset.title);
    seat(pick, pick.querySelector<HTMLElement>(".here"));
  } else showChapter(block, block.dataset.shown ?? "");
  toggle.focus({ preventScroll: true });
}
function showChapter(block: HTMLElement, chapter: string) {
  const parts = [...block.querySelectorAll<HTMLElement>("[data-chapter]")];
  const shown =
    parts.find((part) => part.dataset.chapter === chapter) ?? parts[0];
  if (!shown) return;
  const before = parts.findIndex((part) => !part.hidden);
  block.dataset.shown = shown.dataset.chapter;
  const pick = block.querySelector<HTMLElement>(".cppick");
  if (pick) pick.hidden = true;
  const toggle = block.querySelector("[data-chapter-toggle]");
  toggle?.setAttribute("aria-expanded", "false");
  toggle?.querySelector(".chev")?.classList.remove("open");
  name(block, shown.dataset.place, shown.dataset.title);
  for (const part of parts) part.hidden = part !== shown;
  shown.classList.remove("fwd", "bwd");
  if (before >= 0 && parts[before] !== shown)
    shown.classList.add(parts.indexOf(shown) > before ? "fwd" : "bwd");
  const list = shown.querySelector<HTMLElement>(".cpl");
  if (list) scroller(list).scrollTop = 0;
  seat(list, shown.querySelector<HTMLElement>(".here"));
}
// The module looked at and the place in its list belong to the history entry: a refresh
// and the browser's back and forward show them again.
interface ChapterState {
  chapter: string;
  top: number;
}
function keptChapter(scope: string): ChapterState | null {
  const state: unknown = history.state;
  if (!state || typeof state !== "object" || !("chapters" in state))
    return null;
  const kept = (state.chapters as Record<string, ChapterState>)[scope];
  return kept ?? null;
}
function keepChapter(block: HTMLElement) {
  const scope = block.dataset.chapters ?? "";
  const list = block.querySelector<HTMLElement>(
    "[data-chapter]:not([hidden]) .cpl",
  );
  if (!list) return;
  const state = (history.state ?? {}) as {
    chapters?: Record<string, ChapterState>;
  };
  history.replaceState(
    {
      ...state,
      chapters: {
        ...state.chapters,
        [scope]: {
          chapter: block.dataset.shown ?? "",
          top: Math.round(scroller(list).scrollTop),
        },
      },
    },
    "",
  );
}
const mountedChapters = new WeakSet<HTMLElement>();
function mountChapters() {
  for (const block of document.querySelectorAll<HTMLElement>(
    "[data-chapters]",
  )) {
    const known = mountedChapters.has(block);
    const previousTop =
      block.querySelector(".cps:not([hidden]) .cpl")?.scrollTop ?? 0;
    const kept = keptChapter(block.dataset.chapters ?? "");
    showChapter(block, kept?.chapter ?? block.dataset.current ?? "");
    const list = block.querySelector<HTMLElement>(
      "[data-chapter]:not([hidden]) .cpl",
    );
    if (kept && list) scroller(list).scrollTop = kept.top;
    else if (known && list) {
      list.scrollTop = previousTop;
      seat(list, list.querySelector<HTMLElement>(".here"));
    }
    if (known) continue;
    mountedChapters.add(block);
    let settle = 0;
    block.addEventListener(
      "scroll",
      () => {
        window.clearTimeout(settle);
        settle = window.setTimeout(() => {
          if (block.isConnected) keepChapter(block);
        }, 120);
      },
      { capture: true, passive: true },
    );
    block.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const toggle = target?.closest("[data-chapter-toggle]");
      const choice = target?.closest<HTMLElement>("[data-choose-chapter]");
      if (toggle)
        pickChapter(block, toggle.getAttribute("aria-expanded") !== "true");
      if (choice) {
        showChapter(block, choice.dataset.chooseChapter ?? "");
        block
          .querySelector<HTMLElement>("[data-chapter-toggle]")
          ?.focus({ preventScroll: true });
        keepChapter(block);
      }
    });
  }
}
mountChapters();
document.addEventListener("cabinet:visit", mountChapters);

// Plain lesson links outside the lists use the same return rules as the server.
const lessonPath = /^\/(?:courses\/([0-9a-f-]{36})\/)?lessons\/[0-9a-f-]{36}$/;
const inLesson = () =>
  Boolean(document.querySelector(".lpad,.page.narrow .prose"));
document.addEventListener(
  "click",
  (event) => {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>("a[href]")
        : null;
    if (!link || inLesson() || link.origin !== location.origin || link.search)
      return;
    const match = lessonPath.exec(link.pathname);
    if (!match) return;
    const source = lessonSource(
      location.pathname + location.search,
      match[1] ?? null,
    );
    if (source) link.href = lessonHref(link.pathname + link.hash, source);
  },
  true,
);
// A return to a list finds it where it was left.
const placesKey = "cabinet-places";
const returnKey = "cabinet-return";
function places(): Record<string, number> {
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(placesKey) ?? "{}");
    return kept && typeof kept === "object"
      ? (kept as Record<string, number>)
      : {};
  } catch {
    return {};
  }
}
function scrollWorkspace() {
  return (
    document.querySelector<HTMLElement>(
      ".app.nv-top:not(.solo) > .main > .view",
    ) ?? document.documentElement
  );
}
const thisPage = () => location.pathname + location.search;
function keepPlace(event: Event) {
  if (inLesson()) return;
  try {
    const kept = Object.entries({
      ...places(),
      [event instanceof CustomEvent ? String(event.detail) : thisPage()]:
        Math.round(scrollWorkspace().scrollTop),
    }).slice(-30);
    sessionStorage.setItem(placesKey, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Browser storage may be disabled.
  }
}
window.addEventListener("pagehide", keepPlace);
document.addEventListener("cabinet:before-visit", keepPlace);
document.addEventListener("click", (event) => {
  const link =
    event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>("a[data-return]")
      : null;
  if (!link) return;
  try {
    sessionStorage.setItem(returnKey, link.pathname + link.search);
  } catch {
    // Browser storage may be disabled.
  }
});
function restorePlace() {
  try {
    if (sessionStorage.getItem(returnKey) === thisPage()) {
      const y = places()[thisPage()];
      const current = document.querySelector(".ncc-lesson[aria-current]");
      if (y) {
        const view = scrollWorkspace();
        // Filtering can leave a shorter list. Keep the same room that the
        // live catalogue reserved before the reader opened a collection.
        const catalogue = view.querySelector<HTMLElement>(".rs-page");
        if (catalogue && y > view.scrollHeight - view.clientHeight)
          catalogue.style.minHeight = y + view.clientHeight + "px";
        view.scrollTo({ top: y, behavior: "instant" });
      }
      // The current lesson of a programme is in sight whatever was left there.
      const box = current?.getBoundingClientRect();
      if (box && (box.top < 130 || box.bottom > window.innerHeight - 90))
        current?.scrollIntoView({ block: "center", behavior: "instant" });
    }
    sessionStorage.removeItem(returnKey);
  } catch {
    // Browser storage may be disabled.
  }
}
// The resource module fills the file tree above the description. Restoring
// earlier lets browser scroll anchoring shift the saved position by a row.
if (document.querySelector(".rs-files[data-files]"))
  document.addEventListener("DOMContentLoaded", restorePlace, { once: true });
else restorePlace();
document.addEventListener("cabinet:visit", restorePlace);

// The chosen tab of a course and the one in focus stay in sight; the page keeps its place.
let lifetime = new AbortController();
function mountTabs() {
  lifetime.abort();
  lifetime = new AbortController();
  for (const courseTabs of document.querySelectorAll<HTMLElement>(
    ".ctabs,.section-tabs",
  )) {
    const reveal = (tab: HTMLElement | null) => {
      if (!tab) return;
      const row = courseTabs.getBoundingClientRect();
      const at = tab.getBoundingClientRect();
      const edge = 16;
      if (at.left < row.left + edge)
        courseTabs.scrollLeft -= row.left + edge - at.left;
      else if (at.right > row.right - edge)
        courseTabs.scrollLeft += at.right - row.right + edge;
    };
    const revealCurrent = () =>
      reveal(courseTabs.querySelector<HTMLElement>("[aria-current=page]"));
    revealCurrent();
    const observer = new ResizeObserver(revealCurrent);
    observer.observe(courseTabs);
    lifetime.signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
    courseTabs.addEventListener(
      "focusin",
      (event) => {
        if (event.target instanceof HTMLElement)
          reveal(event.target.closest<HTMLElement>("a"));
      },
      { signal: lifetime.signal },
    );
  }
}
mountTabs();
document.addEventListener("cabinet:visit", mountTabs);

// Finds a control of the filters again after it is drawn anew: a choice has its
// own name, the opener has its sheet.
function filterControl(element: Element | null) {
  const choice = element?.closest<HTMLElement>(
    ".sheet[data-filters] [data-choice]",
  )?.dataset.choice;
  if (choice)
    return `.sheet[data-filters] [data-choice="${CSS.escape(choice)}"]`;
  const sheet =
    element?.closest<HTMLElement>("[data-open-sheet]")?.dataset.openSheet;
  return sheet ? `[data-open-sheet="${CSS.escape(sheet)}"]` : null;
}
let filterTurn = 0;
// A choice in the filter sheet changes the list behind it and keeps the sheet open.
document.addEventListener("click", (event) => {
  const link =
    event.target instanceof Element
      ? event.target.closest<HTMLAnchorElement>(".sheet[data-filters] a")
      : null;
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  const turn = ++filterTurn;
  const { href } = link;
  fetch(href)
    .then(async (reply) => {
      if (!reply.ok) throw new Error();
      const text = await reply.text();
      // A later choice has already asked for another list.
      if (turn !== filterTurn) return;
      // The focus stays where the reader is by now. Some browsers leave it on the
      // page after a tap.
      const focused = document.activeElement;
      const kept = filterControl(focused === document.body ? link : focused);
      const typing =
        focused instanceof HTMLInputElement && focused.closest(".view")
          ? focused
          : null;
      const fresh = new DOMParser().parseFromString(text, "text/html");
      for (const selector of [
        ".view",
        "#filters .shbody",
        "#filters .foot",
        "#topics .shbody",
      ]) {
        const from = fresh.querySelector(selector);
        const to = document.querySelector(selector);
        if (from && to) to.replaceChildren(...from.childNodes);
      }
      history.replaceState(history.state, "", href);
      document.dispatchEvent(new Event("cabinet:filter"));
      if (typing) {
        const field = document.querySelector<HTMLInputElement>(
          `.view input[name="${CSS.escape(typing.name)}"]`,
        );
        if (field) {
          field.value = typing.value;
          field.focus({ preventScroll: true });
          field.setSelectionRange(typing.selectionStart, typing.selectionEnd);
        }
      }
      if (kept)
        document
          .querySelector<HTMLElement>(kept)
          ?.focus({ preventScroll: true });
    })
    .catch(() => {
      if (turn === filterTurn) location.assign(href);
    });
});

document.addEventListener("cabinet:before-visit", () => {
  filterTurn++;
  if (!opened) return;
  window.clearTimeout(closing);
  closing = 0;
  opened = null;
  document.documentElement.style.overflow = "";
  for (const part of document.querySelectorAll<HTMLElement>(
    ".ghead,.main,.side,.nav",
  ))
    part.inert = false;
});

function fitLessonActions(viewport: HTMLElement, signal: AbortSignal) {
  const article = viewport.querySelector<HTMLElement>(".lpad");
  const content = article?.querySelector<HTMLElement>(".prose");
  const footer = article?.querySelector<HTMLElement>(".acts.end");
  if (!article || !content || !footer) return;
  const fit = () => {
    // Measure through the last content block, independent of scrolling and of the footer itself.
    const height =
      content.getBoundingClientRect().bottom -
      article.getBoundingClientRect().top;
    // The bar of a phone lies over the padding of the viewport.
    const bar = parseFloat(getComputedStyle(viewport).paddingTop) || 0;
    footer.hidden = height <= viewport.getBoundingClientRect().height - bar;
  };
  fit();
  const observer = new ResizeObserver(fit);
  for (const element of [viewport, article, content]) observer.observe(element);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}

let scrollControls: AbortController | undefined;
function mountScrollControls() {
  const reading = document.querySelector<HTMLElement>(".rprog");
  const chips = [...document.querySelectorAll<HTMLAnchorElement>(".anb")];
  const bar = document.querySelector<HTMLElement>(".lbar");
  if (!reading && !bar && !chips.length) return;
  scrollControls = new AbortController();
  const { signal } = scrollControls;
  const viewport = scrollWorkspace();
  const target = viewport === document.documentElement ? window : viewport;
  if (reading || bar) {
    if (reading) fitLessonActions(viewport, signal);
    const line = reading?.querySelector<HTMLElement>("i");
    let last = viewport.scrollTop;
    const update = () => {
      const max = viewport.scrollHeight - viewport.clientHeight;
      // The bounce of iOS at both ends is not a change of direction.
      const y = Math.max(0, Math.min(viewport.scrollTop, max));
      const percent = max > 0 ? Math.min(100, Math.round((y * 100) / max)) : 0;
      reading?.setAttribute("aria-valuenow", String(percent));
      if (line) line.style.width = percent + "%";
      if (y > last + 6 && y > 80) bar?.classList.add("hid");
      else if (y < last - 6 || y < 40) bar?.classList.remove("hid");
      last = y;
    };
    target.addEventListener("scroll", update, { passive: true, signal });
    update();
  }

  if (!chips.length) return;
  const row = chips[0]?.parentElement;
  const parts = [...document.querySelectorAll<HTMLElement>(".nsec")];
  const choose = (id: string) => {
    for (const chip of chips)
      chip.classList.toggle("on", chip.hash === "#" + id);
  };
  const follow = () => {
    const edge = (row?.getBoundingClientRect().bottom ?? 0) + 4;
    let current = parts[0];
    for (const part of parts)
      if (part.getBoundingClientRect().top <= edge) current = part;
    if (current) choose(current.id);
  };
  target.addEventListener("scroll", follow, { passive: true, signal });
  for (const chip of chips)
    chip.addEventListener(
      "click",
      (event) => {
        const part = document.getElementById(chip.hash.slice(1));
        if (!part) return;
        event.preventDefault();
        choose(part.id);
        history.replaceState(history.state, "", chip.hash);
        part.scrollIntoView({
          block: "start",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
        });
      },
      { signal },
    );
  follow();
}
mountScrollControls();
document.addEventListener("cabinet:before-visit", () =>
  scrollControls?.abort(),
);
document.addEventListener("cabinet:visit", mountScrollControls);

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const quiz = event.target
    .closest("[data-check-quiz]")
    ?.closest("[data-lesson-quiz]");
  if (!quiz) return;
  const answers = Array.from(
    quiz.querySelectorAll<HTMLInputElement>("input[data-expected]"),
  );
  if (!answers.some((input) => input.checked)) return;
  const correct = answers.every(
    (input) => input.checked === (input.dataset.expected === "true"),
  );
  for (const explanation of quiz.querySelectorAll<HTMLElement>(
    "[data-explanation]",
  ))
    explanation.hidden = false;
  const result = quiz.querySelector('[aria-live="polite"]');
  if (result) result.textContent = correct ? "Верно." : "Попробуй ещё раз.";
});

function matchAnswers(activity: Element) {
  return Array.from(activity.querySelectorAll("fieldset"), (row) => ({
    selected: row.querySelector<HTMLInputElement>("input:checked"),
    feedback: row.querySelector<HTMLElement>("[data-explanation]")!,
  }));
}
function updateMatch(activity: Element) {
  const answers = matchAnswers(activity);
  if (activity.getAttribute("data-lesson-match") === "pairs") {
    const used = new Set(
      answers.flatMap((a) => (a.selected ? [a.selected.value] : [])),
    );
    for (const input of activity.querySelectorAll<HTMLInputElement>(
      "input[type=radio]",
    )) {
      input.disabled = !input.checked && used.has(input.value);
    }
    for (const row of activity.querySelectorAll("fieldset")) {
      row.querySelector<HTMLButtonElement>("[data-clear-match]")!.disabled =
        !row.querySelector("input:checked");
    }
  }
  activity.querySelector<HTMLButtonElement>("[data-check-match]")!.disabled =
    answers.some((a) => !a.selected);
  for (const { feedback } of answers) feedback.hidden = true;
  activity.querySelector('[aria-live="polite"]')!.textContent = "";
}
document.addEventListener("change", (event) => {
  if (!(event.target instanceof HTMLInputElement)) return;
  const activity = event.target.closest("[data-lesson-match]");
  if (activity) updateMatch(activity);
});
document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const clear = event.target.closest("[data-clear-match]");
  if (clear) {
    const input = clear
      .closest("fieldset")
      ?.querySelector<HTMLInputElement>("input:checked");
    if (input) {
      input.checked = false;
      updateMatch(clear.closest("[data-lesson-match]")!);
    }
    return;
  }
  const activity = event.target
    .closest("[data-check-match]")
    ?.closest("[data-lesson-match]");
  if (!activity) return;
  const answers = matchAnswers(activity);
  if (answers.some((a) => !a.selected)) return;
  let correct = 0;
  for (const { selected, feedback } of answers) {
    const matches = selected!.dataset.expected === "true";
    if (matches) correct++;
    feedback.querySelector("strong")!.textContent = matches
      ? "Верно."
      : "Правильная пара:";
    feedback.hidden = false;
  }
  activity.querySelector('[aria-live="polite"]')!.textContent =
    `Верных пар: ${correct} из ${answers.length}.`;
});

document.addEventListener("input", (event) => {
  const field = event.target;
  if (
    !(field instanceof HTMLInputElement) ||
    !field.matches("[data-topic-query]")
  )
    return;
  const query = field.value.trim().toLowerCase();
  for (const option of document.querySelectorAll<HTMLElement>(
    "#topics .topic-option",
  ))
    option.hidden =
      option.dataset.choice !== "topic:" &&
      !option.textContent?.toLowerCase().includes(query);
});
startToolTrail(returnKey);
