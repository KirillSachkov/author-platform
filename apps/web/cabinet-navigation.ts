// The server still owns routing, access checks and the complete HTML of each page.
const id = "[0-9a-f-]{36}";
const readerPaths = [
  /^\/(?:account|courses|club)?$/,
  /^\/courses\/library$/,
  new RegExp("^/courses/(live|announcements)(/" + id + ")?$"),
  new RegExp("^/courses/" + id + "(/navigation)?$"),
  new RegExp("^(/courses/" + id + ")?/lessons/" + id + "$"),
  new RegExp("^/club/(navigation|collections/" + id + ")$"),
  new RegExp("^/communities/" + id + "$"),
];
const modules = new Set([
  "/live.js",
  "/home.js",
  "/community.js",
  "/knowledge.js",
  "/learning-sign-in.js",
  "/learning.js",
  "/account.js",
  "/club.js",
]);
const loaded = new Map<string, Promise<void>>();
function loadFeature(src: string) {
  const prior = loaded.get(src);
  if (prior) return prior;
  const ready = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.type = "module";
    script.src = src;
    script.onload = () => {
      script.remove();
      resolve();
    };
    script.onerror = () => {
      script.remove();
      loaded.delete(src);
      reject(new Error("Page module unavailable"));
    };
    document.head.append(script);
  });
  loaded.set(src, ready);
  return ready;
}
function inAccountFlow() {
  return !!document.querySelector(
    '#signed-in[hidden],#signed-in[aria-busy="true"]',
  );
}
function readerURL(url: URL) {
  return (
    url.origin === location.origin &&
    readerPaths.some((path) => path.test(url.pathname)) &&
    url.hash !== "#connect-telegram" &&
    !url.searchParams.has("edit") &&
    !url.searchParams.has("preview")
  );
}
function features(page: Document) {
  if (
    !page.body.matches(".nv-top:not(.solo)") ||
    page.querySelector("[data-player],[data-recording-player],iframe")
  )
    return null;
  const scripts: string[] = [];
  for (const script of page.querySelectorAll<HTMLScriptElement>("script")) {
    const src = script.getAttribute("src") ?? "";
    if (
      src === "/cabinet-theme.js" ||
      src === "/cabinet.js" ||
      src === "/navigation-prototype.js" ||
      // The role panel of a stand listens to the document.
      src === "/local-roles.js"
    )
      continue;
    if (
      src === "/account.js" &&
      !page.querySelector('#signed-in:not([hidden]):not([aria-busy="true"])')
    )
      return null;
    if (script.type !== "module" || !modules.has(src)) return null;
    scripts.push(src);
  }
  return scripts;
}

// Keep the actual links, their focus and their scroll container when only
// the selection or a count changes. Replace a different section in one paint.
function updateLinks(current: Element, fresh: Element) {
  const links = [...current.querySelectorAll("a")];
  const next = [...fresh.querySelectorAll("a")];
  if (
    links.length !== next.length ||
    links.some(
      (a, i) => a.getAttribute("href") !== next[i]?.getAttribute("href"),
    )
  ) {
    current.replaceChildren(...fresh.childNodes);
    current.scrollLeft = current.scrollTop = 0;
  } else {
    patchChrome(current, fresh);
  }
}

// This only runs on the navigation tree. Keeping the unchanged nodes also
// preserves keyboard focus and the position of a long list of lessons.
function patchChrome(current: Element, fresh: Element) {
  if (current.isEqualNode(fresh)) return;
  for (const attr of current.getAttributeNames())
    if (!fresh.hasAttribute(attr)) current.removeAttribute(attr);
  for (const attr of fresh.attributes)
    if (current.getAttribute(attr.name) !== attr.value)
      current.setAttribute(attr.name, attr.value);
  const old = [...current.childNodes];
  const incoming = [...fresh.childNodes];
  incoming.forEach((node, i) => {
    const child = old[i];
    if (!child) current.append(node);
    else if (
      child instanceof Element &&
      node instanceof Element &&
      child.tagName === node.tagName
    )
      patchChrome(child, node);
    else if (!child.isEqualNode(node)) child.replaceWith(node);
  });
  for (const extra of old.slice(incoming.length)) extra.remove();
}

function readerState() {
  return (history.state ?? {}) as {
    readerEntry?: string;
    readerIndex?: number;
    readerTop?: number;
    programmeModules?: Record<string, boolean>;
  };
}

function syncRegion(page: Document, selector: string, before: Element) {
  const current = document.querySelector(selector);
  const fresh = page.querySelector(selector);
  if (!fresh) {
    current?.remove();
    return;
  }
  if (!current) {
    before.before(fresh);
    return;
  }
  current.setAttribute("aria-label", fresh.getAttribute("aria-label") ?? "");
  updateLinks(current, fresh);
}

function setModule(head: Element, id: string, open: boolean) {
  head.setAttribute("aria-expanded", String(open));
  head.querySelector(".chev")?.classList.toggle("open", open);
  const list = document.getElementById(id);
  if (list) list.hidden = !open;
}
function restoreModules() {
  const saved = readerState().programmeModules;
  if (!saved) return;
  for (const head of document.querySelectorAll(".mhead[aria-controls]")) {
    const id = head.getAttribute("aria-controls")!;
    if (typeof saved[id] === "boolean") setModule(head, id, saved[id]);
  }
}
document.addEventListener("click", (event) => {
  const head =
    event.target instanceof Element &&
    event.target.closest(".mhead[aria-controls]");
  if (!head) return;
  const id = head.getAttribute("aria-controls")!;
  const open = head.getAttribute("aria-expanded") !== "true";
  setModule(head, id, open);
  const state = readerState();
  history.replaceState(
    { ...state, programmeModules: { ...state.programmeModules, [id]: open } },
    "",
  );
});
restoreModules();
// The sidebar of a course opens at the lesson being read.
function showLesson() {
  const tree = document.querySelector(".nc-tree");
  const row = tree?.querySelector(".here") ?? tree?.querySelector(".now");
  if (!tree || !row) return;
  const box = tree.getBoundingClientRect();
  const at = row.getBoundingClientRect();
  if (at.top < box.top || at.bottom > box.bottom)
    tree.scrollTop += at.top - box.top - box.height / 3;
}
showLesson();
export function linkDirection(anchor: HTMLAnchorElement) {
  if (anchor.hasAttribute("data-back")) return "bwd";
  return anchor.closest(
    ".nav,.gnav,.side,.section-tabs,.ctabs,.ctrl,[data-filters]",
  )
    ? ""
    : "fwd";
}

export function startReaderNavigation(enter: (direction: string) => void) {
  const view = document.querySelector<HTMLElement>("main.view");
  const frame = view?.parentElement;
  if (
    !view ||
    !frame ||
    !readerURL(new URL(location.href)) ||
    !features(document)
  )
    return;
  const workspace = view;
  const container = frame;
  let request: AbortController | undefined;
  let rendered = new URL(location.href);
  history.scrollRestoration = "manual";
  let entry: string = readerState().readerEntry ?? entryId();
  let index = readerState().readerIndex ?? 0;
  const positions = new Map<string, number>();
  history.replaceState(
    { ...readerState(), readerEntry: entry, readerIndex: index },
    "",
  );
  function entryId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2);
  }
  function record() {
    positions.set(entry, workspace.scrollTop);
    if (readerState().readerEntry === entry)
      history.replaceState(
        { ...readerState(), readerTop: workspace.scrollTop },
        "",
      );
  }
  window.addEventListener("pagehide", () => {
    record();
    request?.abort();
  });
  const initialTop = readerState().readerTop;
  if (typeof initialTop === "number" && !location.hash)
    workspace.scrollTop = initialTop;

  // Start read-only lists during the press. Never speculate on lessons
  // (visit progress), account actions, or a switch of viewing identity.
  function readPage(url: URL, signal: AbortSignal) {
    return fetch(url, {
      signal,
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
  }
  let press:
    | {
        href: string;
        controller: AbortController;
        response: Promise<Response | null>;
      }
    | undefined;
  function cancelPress() {
    press?.controller.abort();
    press = undefined;
  }
  window.addEventListener("pagehide", cancelPress);
  document.addEventListener("pointercancel", cancelPress);
  document.addEventListener("pointerdown", (event) => {
    cancelPress();
    if (
      !event.isPrimary ||
      event.button ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      inAccountFlow()
    )
      return;
    const link =
      event.target instanceof Element &&
      event.target.closest<HTMLAnchorElement>(
        "a[href]:not([target]):not([download])",
      );
    if (
      !link ||
      link.href === location.href ||
      link.origin !== location.origin ||
      ![
        "/",
        "/?tab=courses",
        "/?tab=materials",
        "/courses",
        "/courses?mine=1",
        "/courses?completed=1",
        "/courses/library",
      ].includes(link.pathname + link.search) ||
      link.hash
    )
      return;
    const controller = new AbortController();
    press = {
      href: link.href,
      controller,
      response: readPage(new URL(link.href), controller.signal).catch(
        () => null,
      ),
    };
    window.setTimeout(() => {
      if (press?.controller === controller) cancelPress();
    }, 1000);
  });

  async function visit(url: URL, traverse: boolean, direction: string) {
    request?.abort();
    const pending = !traverse && press?.href === url.href ? press : undefined;
    if (pending) press = undefined;
    else cancelPress();
    const active = pending?.controller ?? new AbortController();
    const dock = document.querySelector<HTMLElement>("body > .nav");
    const slot = dock
      ? [...dock.querySelectorAll("a")].findIndex((a) => a.href === url.href)
      : -1;
    if (dock && slot >= 0) dock.style.setProperty("--offset", slot * 100 + "%");
    else dock?.style.removeProperty("--offset");
    request = active;
    const targetState = traverse ? readerState() : null;
    const busy = window.setTimeout(
      () => workspace.setAttribute("aria-busy", "true"),
      180,
    );
    try {
      const result = await (pending?.response ?? readPage(url, active.signal));
      if (
        !result?.ok ||
        !result.headers.get("content-type")?.startsWith("text/html")
      )
        throw Error();
      const page = new DOMParser().parseFromString(
        await result.text(),
        "text/html",
      );
      const scripts = features(page);
      const incoming = page.querySelector("main.view");
      const newHeader = page.querySelector(".ghead");
      const header = document.querySelector(".ghead");
      if (
        !scripts ||
        !incoming ||
        !newHeader ||
        !header ||
        newHeader.querySelector(".gcab")?.innerHTML !==
          header.querySelector(".gcab")?.innerHTML ||
        !!newHeader.querySelector(".gadm") !== !!header.querySelector(".gadm")
      )
        throw Error();
      await Promise.all(scripts.map(loadFeature));
      if (active.signal.aborted) return;
      if (inAccountFlow()) {
        if (traverse) location.reload();
        return;
      }
      const courseTabs = workspace.querySelector(
        ".course-body > .section-tabs",
      );
      const switchingCourseTab =
        courseTabs &&
        rendered.pathname === url.pathname &&
        [...courseTabs.querySelectorAll("a")].some(
          (link) => link.href === url.href,
        );
      const courseTop = switchingCourseTab ? workspace.scrollTop : 0;
      const focusCourseTab =
        switchingCourseTab && courseTabs.contains(document.activeElement);
      record();
      document.dispatchEvent(
        new CustomEvent("cabinet:before-visit", {
          detail: rendered.pathname + rendered.search,
        }),
      );
      if (traverse) index = targetState?.readerIndex ?? index;
      else
        history.pushState(
          { readerEntry: entryId(), readerIndex: ++index },
          "",
          url,
        );
      entry = readerState().readerEntry ?? entryId();
      rendered = url;
      document.title = page.title;
      document.body.className = page.body.className;
      patchChrome(header, newHeader);
      updateLinks(document.querySelector(".nav")!, page.querySelector(".nav")!);
      syncRegion(page, ".side", container);
      showLesson();
      syncRegion(
        page,
        ".main > .section-tabs",
        container.firstElementChild ?? workspace,
      );
      // The scrollport itself survives. Only the local bars, dock and content change.
      container.querySelector(".bars")?.remove();
      const bars = page.querySelector(".main > .bars");
      if (bars) workspace.before(bars);
      for (const child of [...container.children])
        if (!child.matches(".section-tabs,.bars,.view")) child.remove();
      for (const child of [...incoming.parentElement!.children])
        if (!child.matches(".section-tabs,.bars,.view")) workspace.after(child);
      for (const script of incoming.querySelectorAll("script")) script.remove();
      workspace.replaceChildren(...incoming.childNodes);
      for (const old of document.querySelectorAll(
        "body > .sheet,body > .scrim",
      ))
        old.remove();
      for (const sheet of page.querySelectorAll("body > .sheet,body > .scrim"))
        document.body.append(sheet);
      document
        .querySelector("[data-toasts]")
        ?.replaceChildren(...page.querySelector("[data-toasts]")!.childNodes);
      restoreModules();
      workspace.scrollTop = traverse
        ? (positions.get(entry) ?? targetState?.readerTop ?? 0)
        : courseTop;
      if (!switchingCourseTab) enter(direction);
      document.dispatchEvent(new Event("cabinet:visit"));
      if (url.hash)
        document
          .getElementById(decodeURIComponent(url.hash.slice(1)))
          ?.scrollIntoView();
      const selectedTab =
        focusCourseTab &&
        workspace.querySelector<HTMLElement>(
          '.course-body > .section-tabs a[aria-current="page"]',
        );
      if (selectedTab) selectedTab.focus({ preventScroll: true });
      else if (
        document.activeElement === document.body ||
        workspace.contains(document.activeElement)
      ) {
        workspace.tabIndex = -1;
        workspace.focus({ preventScroll: true });
      }
    } catch {
      if (!active.signal.aborted) {
        if (traverse) location.reload();
        else location.assign(url.href);
      }
    } finally {
      clearTimeout(busy);
      if (request === active) {
        workspace.removeAttribute("aria-busy");
        dock?.style.removeProperty("--offset");
      }
    }
  }
  document.addEventListener("click", (event) => {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>("a[href]")
        : null;
    if (
      !link ||
      event.defaultPrevented ||
      event.button ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      link.target ||
      link.hasAttribute("download") ||
      link.closest(".sheet[data-filters]")
    )
      return;
    const url = new URL(link.href);
    request?.abort();
    if (
      !readerURL(url) ||
      inAccountFlow() ||
      (url.hash &&
        url.pathname === location.pathname &&
        url.search === location.search)
    )
      return;
    if (url.href === location.href && rendered.href === url.href) {
      if (!link.closest("nav")) return;
      event.preventDefault();
      workspace.scrollTop = 0;
      return;
    }
    event.preventDefault();
    visit(url, false, linkDirection(link)).catch(() =>
      location.assign(url.href),
    );
  });
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (
      event.defaultPrevented ||
      !(form instanceof HTMLFormElement) ||
      form.method !== "get" ||
      form.target ||
      !form.matches('[role="search"]')
    )
      return;
    const url = new URL(form.action);
    if (!readerURL(url)) return;
    url.search = "";
    for (const [key, value] of new FormData(form))
      if (typeof value === "string") url.searchParams.append(key, value);
    event.preventDefault();
    visit(url, false, "").catch(() => location.assign(url.href));
  });
  document.addEventListener("cabinet:filter", () => {
    rendered = new URL(location.href);
  });
  window.addEventListener("popstate", () => {
    request?.abort();
    const url = new URL(location.href);
    if (
      url.pathname === rendered.pathname &&
      url.search === rendered.search &&
      entry === readerState().readerEntry
    ) {
      rendered = url;
      return;
    }
    visit(
      url,
      true,
      (readerState().readerIndex ?? index) > index ? "fwd" : "bwd",
    ).catch(() => location.reload());
  });
}
