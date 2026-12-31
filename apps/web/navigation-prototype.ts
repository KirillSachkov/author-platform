import { mountControls } from "./recording-controls.js";
import { followCodes } from "./video-time.js";
function openStory(index: number) {
  const cards = document.querySelectorAll<HTMLElement>(".story");
  const card = cards[index];
  const dialog = document.querySelector<HTMLDialogElement>(".story-view");
  const template = card?.nextElementSibling;
  if (!dialog || !card || !(template instanceof HTMLTemplateElement)) return;
  dialog.dataset.index = String(index);
  dialog.replaceChildren(template.content.cloneNode(true));
  card.classList.add("seen");
  sessionStorage.setItem("story:" + card.dataset.story, "1");
  if (!dialog.open) dialog.showModal();
  dialog
    .querySelector<HTMLButtonElement>("[data-dismiss]")
    ?.focus({ preventScroll: true });
}
function seenStories() {
  for (const card of document.querySelectorAll<HTMLElement>(".story"))
    card.classList.toggle(
      "seen",
      !!sessionStorage.getItem("story:" + card.dataset.story),
    );
}
seenStories();
document.addEventListener("cabinet:visit", seenStories);
document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const card = event.target.closest(".story");
  if (card) {
    openStory([...document.querySelectorAll(".story")].indexOf(card));
    return;
  }
  const dialog = event.target.closest<HTMLDialogElement>(".story-view");
  if (!dialog) return;
  if (event.target === dialog || event.target.closest("[data-dismiss],a"))
    dialog.close();
  const step = event.target.closest<HTMLElement>("[data-step]");
  if (step) openStory(Number(dialog.dataset.index) + Number(step.dataset.step));
});
document.addEventListener("keydown", (event) => {
  const dialog = document.querySelector<HTMLDialogElement>(".story-view[open]");
  if (
    !dialog ||
    event.altKey ||
    event.metaKey ||
    !["ArrowLeft", "ArrowRight"].includes(event.key)
  )
    return;
  event.preventDefault();
  openStory(
    Number(dialog.dataset.index) + (event.key === "ArrowRight" ? 1 : -1),
  );
});
let startTouch: Touch | undefined;
document.addEventListener("touchstart", (e) => {
  startTouch = e.touches[0];
});
document.addEventListener("touchend", (e) => {
  const dialog = document.querySelector<HTMLDialogElement>(".story-view[open]");
  const end = e.changedTouches[0];
  if (!dialog || !end || !startTouch) return;
  const dx = end.clientX - startTouch.clientX;
  if (
    Math.abs(dx) >
    Math.max(50, Math.abs(end.clientY - startTouch.clientY) * 1.5)
  )
    openStory(Number(dialog.dataset.index) + (dx < 0 ? 1 : -1));
});

document.addEventListener(
  "error",
  (event) => {
    if (
      event.target instanceof HTMLImageElement &&
      event.target.closest(".kc-art")
    )
      event.target.hidden = true;
  },
  true,
);

// Keep the original links and action elements so their routing and handlers survive.
function mountPageHeading() {
  const main = document.querySelector(".app:not(.solo) > .main");
  const title = main?.querySelector<HTMLElement>(".view .page h1.h1");
  if (!main || !title || title.closest(".object-heading,.authw,.pform,.pstat"))
    return;
  const source =
    main.querySelector(".course-path") ??
    main.querySelector(":scope > .bars > .cbar");
  const back = source?.querySelector<HTMLAnchorElement>("a[data-back]");
  if (!source || !back) return;
  const heading = document.createElement("div");
  heading.className = "object-heading";
  title.before(heading);
  const label = back.textContent.trim();
  back.setAttribute(
    "aria-label",
    label.startsWith("К ") ? label : `Назад – ${label}`,
  );
  back.replaceChildren(...back.querySelectorAll("svg"));
  back.className = "object-back";
  heading.append(back, title);
  heading.append(...source.children);
  if (!source.childElementCount) source.remove();
}
function mountLibrary() {
  mountPageHeading();

  for (const route of document.querySelectorAll<HTMLDetailsElement>(
    ".kf-route",
  )) {
    const steps = [...route.querySelectorAll<HTMLInputElement>("input")];
    const go = route.querySelector<HTMLAnchorElement>(".kf-go")!;
    const key = "path:" + route.dataset.path + ":";
    if (sessionStorage.getItem(key + "open") !== null)
      route.open = sessionStorage.getItem(key + "open") === "1";
    route.ontoggle = () =>
      sessionStorage.setItem(key + "open", route.open ? "1" : "0");
    const update = () => {
      const next = steps.find((s) => !s.checked);
      const count = steps.filter((s) => s.checked).length;
      route.querySelector("output")!.textContent =
        `Пройдено ${count} из ${steps.length}`;
      go.textContent = !next
        ? "Пройти ещё раз"
        : count
          ? "Продолжить"
          : "Начать маршрут";
      go.href = (next ?? steps[0]!).closest("li")!.querySelector("a")!.href;
    };
    for (const step of steps) {
      step.checked = sessionStorage.getItem(key + step.value) === "1";
      step.onchange = () => {
        sessionStorage.setItem(key + step.value, step.checked ? "1" : "0");
        update();
      };
    }
    go.onclick = () => {
      if (steps.every((s) => s.checked))
        for (const step of steps) sessionStorage.removeItem(key + step.value);
    };
    update();
  }

  const form = document.querySelector<HTMLFormElement>("form.kf");
  const results = document.querySelector<HTMLElement>(".kf-layout #materials");
  if (!form || !results) return;
  const output = form.querySelector("output")!;
  const clear = form.querySelector<HTMLButtonElement>("[data-clear]")!;
  const more = form.querySelector<HTMLButtonElement>("[data-more]")!;
  const extra = form.querySelector<HTMLElement>(".kf-extra")!;
  const saved = new URL(location.href).searchParams.get("filter") === "saved";
  const controls = [...form.querySelectorAll("input")];
  const applied = form
    .closest(".kp")!
    .querySelector<HTMLElement>(".kf-applied")!;
  const total = more.querySelector<HTMLElement>("[data-total]")!;
  const pickers = [...form.querySelectorAll<HTMLElement>(".kf-picker")].map(
    (picker) => {
      const trigger = picker.querySelector<HTMLButtonElement>(".kf-trigger")!;
      const input = picker.querySelector("input")!;
      const menu = picker.querySelector<HTMLElement>(".kf-menu")!;
      const options = [...menu.querySelectorAll("button")];
      const selected = () =>
        options.find((o) => o.value === input.value) ?? options[0]!;
      function position() {
        // Wide windows enlarge the page, so the menu counts in enlarged pixels.
        const box = trigger.getBoundingClientRect();
        const page = document.body;
        const scale = page.getBoundingClientRect().width / page.offsetWidth;
        const top = box.top / scale,
          bottom = box.bottom / scale,
          right = box.right / scale;
        const above = top - 90,
          below = innerHeight / scale - bottom - (innerWidth < 960 ? 92 : 20);
        const flip = below < menu.scrollHeight && above > below;
        menu.style.maxHeight =
          Math.max(80, Math.min(340, flip ? above : below)) + "px";
        menu.removeAttribute("data-scrolls");
        menu.toggleAttribute(
          "data-scrolls",
          menu.scrollHeight > menu.clientHeight,
        );
        menu.style.left =
          Math.max(
            10,
            Math.min(
              right - menu.offsetWidth,
              innerWidth / scale - menu.offsetWidth - 10,
            ),
          ) + "px";
        menu.style.top =
          (flip ? top - 8 - menu.offsetHeight : bottom + 8) + "px";
      }
      function focusOption(option: HTMLButtonElement) {
        option.focus({ preventScroll: true });
        const top = option.offsetTop,
          bottom = top + option.offsetHeight;
        if (top < menu.scrollTop) menu.scrollTop = top;
        else if (bottom > menu.scrollTop + menu.clientHeight)
          menu.scrollTop = bottom - menu.clientHeight;
      }
      menu.ontoggle = () => {
        const open = menu.matches(":popover-open");
        trigger.setAttribute("aria-expanded", String(open));
        if (open) {
          position();
          focusOption(selected());
        }
      };
      trigger.onkeydown = (e) => {
        if (["ArrowDown", "ArrowUp"].includes(e.key)) {
          e.preventDefault();
          menu.showPopover();
        }
      };
      menu.onkeydown = (e) => {
        const i = options.indexOf(document.activeElement as HTMLButtonElement);
        const n = options.length;
        const target = (
          {
            ArrowDown: (i + 1) % n,
            ArrowUp: (i + n - 1) % n,
            Home: 0,
            End: n - 1,
          } as Record<string, number>
        )[e.key];
        if (target !== undefined) {
          e.preventDefault();
          focusOption(options[target]!);
        }
        if (e.key === "Escape" || e.key === "Tab") {
          menu.hidePopover();
          trigger.focus({ preventScroll: true });
        }
      };
      for (const option of options)
        option.onclick = () => {
          menu.hidePopover();
          trigger.focus({ preventScroll: true });
          input.value = option.value;
          refresh();
        };
      return () => {
        trigger.querySelector("[data-caption]")!.textContent =
          selected().textContent;
        trigger.classList.toggle("chosen", !!input.value);
        options.forEach((o) =>
          o.setAttribute("aria-checked", String(o === selected())),
        );
      };
    },
  );
  const chips = [
    ...form.querySelectorAll<HTMLButtonElement>("button[data-key]"),
  ];
  // Keep the current viewport inside the document even when the last row disappears.
  const page = form.closest<HTMLElement>(".kp")!;
  const viewport = page.closest<HTMLElement>(".view")!;
  function keepViewport() {
    const remaining =
      viewport.getBoundingClientRect().bottom -
      page.getBoundingClientRect().top -
      parseFloat(getComputedStyle(viewport).paddingBottom);
    page.style.minHeight =
      viewport.scrollTop > 0 ? Math.ceil(remaining) + "px" : "";
  }
  function expand(show: boolean) {
    keepViewport();
    extra.hidden = !show;
    more.setAttribute("aria-expanded", String(show));
    applied.hidden = show || !applied.childElementCount;
  }
  const shelf = document.querySelector<HTMLElement>(
    ".kf-sets:not(.rs-collections)",
  );
  const sets = [...document.querySelectorAll<HTMLElement>("[data-set]")];
  function updateShelf() {
    const caption = applied.closest<HTMLElement>(".saved-caption");
    if (!shelf) {
      if (caption) extra.after(caption);
      return;
    }

    for (const set of sets) {
      const key = "set:" + set.dataset.set;
      const marked = sessionStorage.getItem(key) === "1";
      const button = set.querySelector("button")!;
      button.setAttribute("aria-pressed", String(marked));
      button.setAttribute(
        "aria-label",
        marked ? "Убрать подборку из закладок" : "Сохранить подборку",
      );
      button.onclick = () => {
        sessionStorage.setItem(key, marked ? "0" : "1");
        updateShelf();
      };
      set.hidden = saved && !marked;
    }
    shelf.hidden = !sets.some((s) => !s.hidden);
    if (caption) (shelf.hidden ? extra : shelf).after(caption);
  }
  updateShelf();
  function sync() {
    keepViewport();
    for (const button of chips) {
      const input = controls.find((c) => c.name === button.dataset.key);
      const values = input?.hasAttribute("data-multiple")
        ? input.value.split(",")
        : [input?.value];
      button.setAttribute(
        "aria-pressed",
        String(values.includes(button.value)),
      );
    }
    for (const update of pickers) update();
    applied.replaceChildren();
    for (const button of chips.filter(
      (c) =>
        extra.contains(c) &&
        c.value &&
        c.getAttribute("aria-pressed") === "true",
    )) {
      const remove = document.createElement("button");
      remove.type = "button";
      const label = document.createElement("span");
      label.textContent = button.textContent;
      remove.append(label);
      remove.setAttribute("aria-label", "Убрать фильтр " + button.textContent);
      remove.onclick = () => {
        controls.find((c) => c.name === button.dataset.key)!.value = "";
        refresh();
        more.focus({ preventScroll: true });
      };
      applied.append(remove);
    }
    total.hidden = !applied.childElementCount;
    total.textContent = String(applied.childElementCount);
    applied.hidden = !extra.hidden || total.hidden;
    clear.hidden = !controls.some((c) => c.value);
    output.textContent = results!.dataset.count ?? "";
  }
  expand(
    Boolean((history.state as { moreFilters?: boolean } | null)?.moreFilters),
  );
  sync();
  let timer = 0;
  let request: AbortController | undefined;
  function refresh(delay = 0) {
    sync();
    window.clearTimeout(timer);
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const url = new URL(location.href);
    url.searchParams.delete("pages");
    for (const c of controls) {
      if (c.value) url.searchParams.set(c.name, c.value);
      else url.searchParams.delete(c.name);
    }
    if (saved) url.searchParams.set("filter", "saved");
    const fragment = new URL(url);
    fragment.searchParams.set("fragment", "results");
    results!.setAttribute("aria-busy", "true");
    const loadResults = async () => {
      if (!form!.isConnected) return;
      try {
        const response = await fetch(fragment, { signal: controller.signal });
        const next = new DOMParser()
          .parseFromString(await response.text(), "text/html")
          .querySelector<HTMLElement>("#materials[data-count]");
        if (!response.ok || !next) throw new Error();
        if (controller.signal.aborted || !form!.isConnected) return;
        keepViewport();
        results!.replaceChildren(...next.childNodes);
        results!.dataset.count = next.dataset.count ?? "";
        output.textContent = results!.dataset.count;
        history.replaceState(history.state, "", url);
        document.dispatchEvent(new Event("cabinet:filter"));
      } catch {
        if (!controller.signal.aborted)
          output.textContent = "Не удалось обновить. Повтори поиск.";
      } finally {
        if (!controller.signal.aborted) results!.removeAttribute("aria-busy");
      }
    };
    timer = window.setTimeout(() => {
      loadResults().catch(() => {
        output.textContent = "Повтори поиск.";
      });
    }, delay);
  }
  const isResources = form.closest(".rs-page") !== null;
  form.closest(".kp")!.addEventListener("bookmark-change", (e) => {
    const label = document.querySelector(
      isResources
        ? 'a[href="/courses/resources?filter=saved"] .fm-label'
        : 'a[href="/courses/library?filter=saved"] .fm-label',
    );
    if (label && e.target instanceof HTMLButtonElement) {
      const node =
        label.parentElement!.querySelector(".fmc") ??
        document.createElement("span");
      node.className = "fmc";
      const count =
        Number(node.textContent || 0) +
        (e.target.getAttribute("aria-pressed") === "true" ? 1 : -1);
      node.textContent = count > 0 || isResources ? String(count) : "";
      label.after(node);
      if (isResources) {
        const tab = document.querySelector(
          'a[href="/courses/resources?filter=saved"] [data-resource-count]',
        );
        if (tab) tab.textContent = String(count);
      }
    }
    if (saved) refresh();
  });
  more.onclick = () => {
    expand(extra.hidden);
    history.replaceState({ ...history.state, moreFilters: !extra.hidden }, "");
  };
  for (const button of chips)
    button.onclick = () => {
      const select = controls.find((c) => c.name === button.dataset.key)!;
      if (select.hasAttribute("data-multiple") && button.value) {
        const values = new Set(select.value.split(",").filter(Boolean));
        if (!values.delete(button.value)) values.add(button.value);
        select.value = [...values].join(",");
      } else
        select.value =
          button.hasAttribute("data-toggle") && select.value === button.value
            ? ""
            : button.value;
      refresh();
    };
  clear.onclick = (event) => {
    for (const c of controls) c.value = "";
    refresh();
    if (!event.detail) more.focus({ preventScroll: true });
  };
  form.oninput = (e) => {
    if (e.target instanceof HTMLInputElement) refresh(180);
  };

  form.onsubmit = (e) => {
    e.preventDefault();
    refresh();
  };
}
mountLibrary();
document.addEventListener("cabinet:visit", mountLibrary);

function closePicker() {
  document.querySelector<HTMLElement>(".kf-menu:popover-open")?.hidePopover();
}
window.addEventListener("resize", closePicker);
document.addEventListener(
  "scroll",
  (e) => {
    if (!(e.target instanceof Element && e.target.closest(".kf-menu")))
      closePicker();
  },
  true,
);

// The list of courses of a material closes like any menu.
const courseLists = ":is(.mc-many, .kc-courses)";
function closeCourses(except?: Element | null) {
  for (const list of document.querySelectorAll<HTMLDetailsElement>(
    courseLists + "[open]",
  ))
    if (list !== except) list.open = false;
}
document.addEventListener("click", (event) => {
  if (event.target instanceof Element)
    closeCourses(event.target.closest(courseLists));
});
document.addEventListener("keydown", (event) => {
  const list = document.querySelector<HTMLElement>(courseLists + "[open]");
  if (event.key !== "Escape" || !list) return;
  closeCourses();
  list.querySelector("summary")?.focus();
});

document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const opener = target.closest<HTMLElement>("[data-open-chapter]");
  if (opener) {
    const dialog = document.getElementById(opener.dataset.openChapter ?? "");
    if (!(dialog instanceof HTMLDialogElement)) return;
    opener.focus({ preventScroll: true });
    dialog.showModal();
    const lessons = dialog.querySelector(".chapter-lessons");
    if (lessons) lessons.scrollTop = 0;
    dialog.querySelector(".les.cur")?.scrollIntoView({ block: "nearest" });
    return;
  }
  const dialog = target.closest<HTMLDialogElement>(".chapter-dialog");
  if (dialog && (target === dialog || target.closest("[data-close-chapter]")))
    dialog.close();
});
document.addEventListener("cabinet:before-visit", () => {
  document.querySelector<HTMLDialogElement>(".chapter-dialog[open]")?.close();
});

document.addEventListener("pointerdown", (event) => {
  if (
    !event.isPrimary ||
    event.button !== 0 ||
    !(event.target instanceof Element)
  )
    return;
  const grip = event.target.closest<HTMLElement>(".chapter-grip");
  const dialog = grip?.closest<HTMLDialogElement>("dialog");
  if (!grip || !dialog) return;
  const start = event.clientY;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  grip.setPointerCapture(event.pointerId);
  grip.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId === event.pointerId)
        dialog.style.translate = `0 ${Math.max(0, e.clientY - start)}px`;
    },
    options,
  );
  const reset = () => {
    listeners.abort();
    dialog.style.removeProperty("translate");
  };
  grip.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerId !== event.pointerId) return;
      if (e.clientY - start > Math.min(96, dialog.clientHeight * 0.2))
        dialog.close();
      reset();
    },
    options,
  );
  grip.addEventListener("lostpointercapture", reset, options);
  dialog.addEventListener("close", reset, options);
});

function mountRecordings(prose: Element) {
  for (const section of prose.querySelectorAll(".linked-recording")) {
    const video = section.querySelector("video");
    if (!video || video.dataset.ready) continue;
    video.dataset.ready = "1";
    mountControls(video);
    const error = section.querySelector<HTMLElement>("[data-video-error]");
    video.onerror = () => {
      if (error) error.hidden = false;
    };
    video.onplaying = () => {
      if (error) error.hidden = true;
    };
    const chapters = [
      ...section.querySelectorAll<HTMLButtonElement>("button[data-seek]"),
    ];
    const seek = (seconds: number) => {
      video.currentTime = seconds;
      void video.play().catch(() => {
        if (video.error && error) error.hidden = false;
      });
    };
    // A time in the text need not be the start of a part of the recording.
    for (const link of prose.querySelectorAll<HTMLAnchorElement>(
      'a[href^="#t="]',
    )) {
      const seconds = /^#t=(\d{1,6})$/.exec(link.hash)?.[1];
      // With several recordings the one that lists this time takes the link.
      const listed = chapters.some((row) => row.dataset.seek === seconds);
      if (seconds && (listed || !link.onclick))
        link.onclick = (event) => {
          event.preventDefault();
          seek(Number(seconds));
        };
    }
    const codes = section.querySelector("nav");
    if (codes) {
      const follow = followCodes(
        codes,
        chapters.map((row) => ({ at: Number(row.dataset.seek), row })),
      );
      video.ontimeupdate = () => follow(video.currentTime);
    }
    for (const button of chapters) {
      button.onclick = () => {
        seek(Number(button.dataset.seek));
      };
    }
  }
}

const copyIcon =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="13" height="13" rx="2.5"/><path d="M16 8V5.5A2.5 2.5 0 0 0 13.5 3h-8A2.5 2.5 0 0 0 3 5.5v8A2.5 2.5 0 0 0 5.5 16H8"/></svg>';
const copiedIcon =
  '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
// A dark block with one button that takes the whole text.
function mountCode(pre: HTMLPreElement) {
  if (pre.parentElement?.classList.contains("reading-code")) return;
  const code = pre.querySelector("code");
  const language = /(?:^|\s)language-(\S+)/.exec(code?.className ?? "")?.[1];
  // A paragraph of a prompt wraps at a set width. Code and drawings keep their lines.
  const prompt = !!code && (!language || /^(?:text|txt|plain)$/.test(language));
  const wrap = document.createElement("div");
  wrap.className = "reading-code" + (prompt ? " prompt" : "");
  const head = document.createElement("div");
  const label = document.createElement("span");
  label.textContent = prompt ? "" : (language ?? "");
  const copy = document.createElement("button");
  copy.type = "button";
  copy.title = "Скопировать";
  copy.setAttribute("aria-label", "Скопировать");
  copy.innerHTML = copyIcon;
  const status = document.createElement("span");
  status.className = "sr";
  status.setAttribute("role", "status");
  let reset = 0;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent || "");
      copy.innerHTML = copiedIcon;
      status.textContent = "Скопировано";
    } catch {
      getSelection()?.selectAllChildren(pre);
      label.textContent = status.textContent =
        "Не удалось скопировать. Текст выделен";
    }
    window.clearTimeout(reset);
    reset = window.setTimeout(() => {
      copy.innerHTML = copyIcon;
      status.textContent = "";
      label.textContent = prompt ? "" : (language ?? "");
    }, 2000);
  };
  head.append(label, copy);
  pre.replaceWith(wrap);
  wrap.append(head, pre, status);
  // Safari gives the keyboard no way into a scrolling block by itself.
  new ResizeObserver(() => {
    const scrolls =
      pre.scrollWidth > pre.clientWidth || pre.scrollHeight > pre.clientHeight;
    if (scrolls) {
      pre.tabIndex = 0;
      pre.setAttribute("role", "group");
      pre.setAttribute("aria-label", prompt ? "Промпт" : "Код");
    } else
      for (const name of ["tabindex", "role", "aria-label"])
        pre.removeAttribute(name);
  }).observe(pre);
}
function mountReadingTools() {
  const prose = document.querySelector(".prose");
  if (!prose) return;
  mountRecordings(prose);
  for (const image of prose.querySelectorAll<HTMLImageElement>(
    "figure .fig img",
  )) {
    const figure = image.closest("figure")!;
    if (figure.querySelector(".zoom-figure")) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "zoom-figure";
    button.innerHTML =
      '<svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6m0 6 7-7"/></svg>';
    button.setAttribute("aria-label", "Увеличить схему или изображение");
    image.closest(".fig")?.append(button);
    button.onclick = () => {
      const dialog = document.createElement("dialog");
      dialog.className = "reading-zoom";
      dialog.setAttribute("aria-label", image.alt || "Иллюстрация");
      // The page may show a smaller copy. Enlarging needs the original.
      const original = new URL(image.currentSrc || image.src);
      original.searchParams.delete("w");
      const full = new Image();
      full.alt = image.alt;
      full.src = original.href;
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Закрыть";
      close.onclick = () => dialog.close();
      dialog.onclick = (e) => {
        if (e.target === dialog) dialog.close();
      };
      dialog.onclose = () => dialog.remove();
      dialog.append(close, full);
      figure.append(dialog);
      dialog.showModal();
    };
  }
  for (const pre of prose.querySelectorAll("pre")) mountCode(pre);
  for (const link of prose.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (link.origin !== location.origin) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  }
}
mountReadingTools();
document.addEventListener("cabinet:visit", mountReadingTools);
