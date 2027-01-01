import {
  libraryFile,
  libraryPath,
  libraryTarget,
} from "../../packages/contracts/club-library.js";
import { copyText } from "./copy-text.js";
import { installChosen, type Composition } from "./tool-composition.js";

// A page of one tool. All it shows comes from the server and is read without
// this module: here it only answers a press without loading the page again.
const toast = (text: string) =>
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
const all = <T extends HTMLElement>(
  selector: string,
  root: ParentNode = page,
) => [...root.querySelectorAll<T>(selector)];
const page =
  document.querySelector<HTMLElement>(".tl-page") ??
  document.createElement("div");

function address(change: Record<string, string>) {
  const url = new URL(location.href);
  url.hash = "";
  for (const [key, value] of Object.entries(change))
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  history.replaceState(history.state, "", url);
}

// ---- The diagram ----

/** A chain that does not fit in a row goes on in the next one, back and forth. */
function layOut(line: HTMLElement) {
  const cells = [...line.children] as HTMLElement[];
  const free = line.classList.contains("tl-free");
  const style = getComputedStyle(line);
  const width =
    line.clientWidth -
    parseFloat(style.paddingLeft) -
    parseFloat(style.paddingRight);
  const fit = Math.floor(width / Number(line.dataset.min));
  let columns = Math.max(1, Math.min(cells.length, fit));
  const rows = Math.ceil(cells.length / columns);
  if (rows > 1) columns = Math.ceil(cells.length / rows);
  line.dataset.laid = "";
  line.style.gridTemplateColumns =
    rows === 1 && !free
      ? cells
          .map(
            (c) => `minmax(0,${c.classList.contains("tl-has") ? 1.55 : 1}fr)`,
          )
          .join(" ")
      : `repeat(${columns},minmax(0,1fr))`;
  cells.forEach((cell, index) => {
    const row = Math.floor(index / columns);
    const at = index % columns;
    const reverse = !free && row % 2 === 1;
    cell.style.gridRow = String(row + 1);
    cell.style.gridColumn = String(reverse ? columns - at : at + 1);
    cell.dataset.dir =
      free || index === cells.length - 1
        ? ""
        : at === columns - 1
          ? "d"
          : reverse
            ? "l"
            : "r";
  });
  if (free) return;
  const middles = cells.map((cell) => {
    const box = cell.getBoundingClientRect();
    return box.left + box.width / 2;
  });
  cells.forEach((cell, index) => {
    const next = middles[index + 1];
    if (next !== undefined)
      cell.style.setProperty(
        "--len",
        Math.abs(next - middles[index]!).toFixed(1) + "px",
      );
  });
}
const layAll = () => all(".tl-line").forEach(layOut);

const nodes = () => all<HTMLAnchorElement>("[data-node]");
function openNode(id: string) {
  for (const node of nodes())
    if (node.dataset.node === id) node.setAttribute("aria-current", "true");
    else node.removeAttribute("aria-current");
  for (const pane of all("[data-pane]")) pane.hidden = pane.dataset.pane !== id;
  address({ [composition ? "part" : "node"]: id });
}
function nextNode(event: KeyboardEvent) {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  const node =
    event.target instanceof Element && event.target.closest("[data-node]");
  if (!step || !node || event.altKey || event.ctrlKey || event.metaKey) return;
  const list = nodes();
  const next = list[list.indexOf(node as HTMLAnchorElement) + step];
  if (!next) return;
  event.preventDefault();
  next.focus();
  openNode(next.dataset.node!);
}

// ---- What to install ----

const composed = page.querySelector<HTMLElement>("[data-composition]");
const composition =
  composed && (JSON.parse(composed.dataset.composition!) as Composition);
let copyAttempt = 0;
function chooseParts(whole: Composition, off: string[]) {
  copyAttempt++;
  page.dispatchEvent(new Event("composition-change"));
  for (const detail of [copied, copyFailure])
    document.dispatchEvent(
      new CustomEvent("cabinet-toast-dismiss", { detail }),
    );
  address({ without: off.join(",") });
  const choice = installChosen(whole, off);
  for (const control of all("[data-switch]"))
    control.setAttribute(
      "aria-checked",
      String(!off.includes(control.dataset.switch!)),
    );
  for (const node of nodes()) {
    const left = off.includes(node.dataset.node!);
    node.classList.toggle("tl-off", left);
    node.querySelector<HTMLElement>("[data-off]")!.hidden = !left;
  }
  page.querySelector("[data-install]")!.textContent =
    choice.count === choice.total
      ? "Поставить всё"
      : `Поставить ${choice.count} из ${choice.total}`;
  page.querySelector("[data-prompt]")!.textContent = choice.prompt;
  const added = page.querySelector<HTMLElement>("[data-added]")!;
  added.hidden = !choice.added.length;
  added.querySelector("span")!.textContent = choice.added.join(", ");
  const key = JSON.parse(page.dataset.target!) as {
    id: string;
    version: string;
  };
  page.dataset.download = JSON.stringify({
    id: key.id,
    version: key.version,
    components: choice.components,
  });
  for (const button of all<HTMLButtonElement>(
    '[data-rs="archive"],#cl-choice button,#by-agent [data-copy-text]',
  ))
    button.disabled = !choice.count || button.hasAttribute("aria-busy");
}
function toggle(control: HTMLElement, whole: Composition) {
  const id = control.dataset.switch!;
  const without = new URL(location.href).searchParams.get("without");
  const off = new Set(without?.split(","));
  if (!off.delete(id)) off.add(id);
  chooseParts(
    whole,
    whole.parts.map((p) => p.id).filter((key) => off.has(key)),
  );
}
function openTab(tab: HTMLElement) {
  for (const other of all('[role="tab"]')) {
    const on = other === tab;
    other.setAttribute("aria-selected", String(on));
    other.tabIndex = on ? 0 : -1;
    document.getElementById(other.getAttribute("aria-controls")!)!.hidden = !on;
  }
}
function mountTabs() {
  const tabs = all('[role="tab"]');
  if (!tabs[0]) return;
  tabs[0].parentElement!.hidden = false;
  openTab(tabs[0]);
  tabs[0].parentElement!.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const other = tabs.find((t) => t.tabIndex < 0)!;
    openTab(other);
    other.focus();
  });
}

// ---- The text of a file ----

const source = () => page.querySelector<HTMLElement>("[data-name]");
const copied = "Скопировано";
const copyFailure = "Не удалось скопировать. Выдели текст вручную.";
async function copy(text: string, current = () => true) {
  const done = await copyText(text, current);
  if (current()) toast(done ? copied : copyFailure);
}
// A fresh page checks access to the placement as well as to the edition.
// Equal wording alone does not mean the edition is still current.
async function freshTool(url: URL) {
  const reply = await fetch(url, { cache: "no-store", redirect: "error" });
  if (!reply.ok) throw new Error();
  const next = new DOMParser()
    .parseFromString(await reply.text(), "text/html")
    .querySelector<HTMLElement>(".tl-page");
  if (!page.dataset.target || next?.dataset.target !== page.dataset.target)
    throw new Error();
  return next;
}
function wording(button: HTMLElement) {
  return (
    button.closest("[data-copy-scope]")?.querySelector("[data-copy-source]")
      ?.textContent ?? button.dataset.copyText
  );
}
function copyWording(button: HTMLElement) {
  const attempt = ++copyAttempt;
  const selector = "[data-copy-text]";
  const index = all(selector).indexOf(button);
  const active = () =>
    attempt === copyAttempt &&
    button.isConnected &&
    !button.closest("[hidden]");
  const text = wording(button);
  freshTool(new URL(location.href))
    .then(async (next) => {
      if (!active()) return;
      const current = all(selector, next)[index];
      if (
        !current ||
        !text?.trim() ||
        text !== wording(current) ||
        text !== wording(button)
      )
        throw new Error();
      await copy(text, active);
    })
    .catch(() => {
      if (active())
        toast("Не удалось подтвердить доступ и актуальность. Обнови страницу.");
    });
}
async function deliverFile(download: boolean) {
  const field = source();
  if (!field) throw new Error();
  const target = libraryTarget.parse(JSON.parse(page.dataset.target!));
  const path = field.dataset.path;
  const response = await fetch(libraryPath + "/file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target, path }),
    redirect: "error",
    cache: "no-store",
  });
  if (!response.ok) throw new Error();
  const file = libraryFile.parse(await response.json());
  if (
    !field.isConnected ||
    file.path !== path ||
    file.sha256 !== field.dataset.sha256
  )
    throw new Error();
  if (!download) return copy(file.data, () => field.isConnected);
  const link = document.createElement("a");
  link.download = field.dataset.name!;
  link.href = URL.createObjectURL(
    new Blob([file.data], { type: "text/plain;charset=utf-8" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
let turn = 0;
async function openFile(link: HTMLAnchorElement) {
  const mine = ++turn;
  const url = new URL(link.href);
  const file = url.searchParams.get("file")!;
  const ask = new URL(location.href);
  ask.searchParams.set("file", file);
  const next = (await freshTool(ask)).querySelector("[data-file-region]");
  if (!next) throw new Error();
  if (mine !== turn) return;
  page.querySelector("[data-file-region]")!.replaceWith(next);
  address({ file });
  next
    .querySelector<HTMLElement>('[data-file][aria-current="true"]')
    ?.focus({ preventScroll: true });
}
function unfold(link: HTMLAnchorElement) {
  const text = page.querySelector(".tl-src")!;
  const folded = text.classList.toggle("tl-cut");
  link.textContent = folded ? "Показать целиком" : "Свернуть";
  address({ full: folded ? "" : "1" });
  if (folded)
    document.getElementById("text")!.scrollIntoView({ block: "start" });
}

page.addEventListener("click", (event) => {
  const control =
    event.target instanceof Element
      ? event.target.closest<HTMLElement>("a,button")
      : null;
  if (!control || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const { dataset } = control;
  const answer = () => event.preventDefault();
  if (dataset.node) {
    answer();
    openNode(dataset.node);
  } else if (dataset.switch && composition) {
    answer();
    toggle(control, composition);
  } else if (
    "copyFile" in dataset ||
    "saveFile" in dataset ||
    ("copyText" in dataset && control.closest("[data-file-region]"))
  ) {
    deliverFile("saveFile" in dataset).catch(() =>
      toast("Не удалось подтвердить доступ к файлу. Обнови страницу."),
    );
  } else if ("copyText" in dataset) {
    copyWording(control);
  } else if ("file" in dataset) {
    answer();
    openFile(control as HTMLAnchorElement).catch(() =>
      location.assign((control as HTMLAnchorElement).href),
    );
  } else if ("full" in dataset) {
    answer();
    unfold(control as HTMLAnchorElement);
  } else if ("install" in dataset) {
    answer();
    document.getElementById("install")!.scrollIntoView({
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  } else if (control.role === "tab") openTab(control);
});
page.addEventListener("keydown", (event) => {
  nextNode(event);
  // A switch answers to the space bar as well.
  if (
    event.key === " " &&
    event.target instanceof HTMLElement &&
    event.target.dataset.switch
  ) {
    event.preventDefault();
    event.target.click();
  }
});

// ---- The place on the page ----

mountTabs();
layAll();
new ResizeObserver(layAll).observe(page);
const view = document.querySelector<HTMLElement>("main.view");
const state = history.state as { toolTop?: number } | null;
if (view && state?.toolTop && page.isConnected) view.scrollTop = state.toolTop;
window.addEventListener("pagehide", () => {
  if (view && page.isConnected)
    history.replaceState({ ...history.state, toolTop: view.scrollTop }, "");
});
