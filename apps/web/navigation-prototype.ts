import { readerPath } from "./reader-path.js";
// Fixed layout for the closed reader preview.
const root = document.documentElement;
root.dataset.layout = "D";
export {};
document.addEventListener("change", (e) => {
  const target = e.target;
  if (target instanceof HTMLSelectElement && target.matches("[data-pick]")) {
    const selected = Number(target.value);
    document.querySelectorAll<HTMLElement>(".hp-study").forEach((card, i) => {
      card.hidden = i !== selected;
      const pick = card.querySelector<HTMLSelectElement>("select")!;
      pick.value = String(i);
      if (!card.hidden) pick.focus({ preventScroll: true });
    });
  }
});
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

// Compare the same results without changing the learner's library.
root.dataset.cards = "A";
root.dataset.tools = "B";
document.addEventListener("click", (e) => {
  if (!(e.target instanceof Element)) return;

  if (!e.target.closest("[data-demo]") || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  const player = document.createElement("dialog");
  player.className = "kc-video";
  player.innerHTML =
    '<form method="dialog"><button class="pillb">Закрыть</button></form><h2 class="h2">Как меняется высота звука</h2><video controls autoplay playsinline src="/cards-prototype.mp4"></video>';
  document.body.append(player);
  const video = player.querySelector("video")!;
  video.onloadedmetadata = () => {
    video.currentTime = Number(sessionStorage.getItem("demo-video") || 0);
  };
  player.onclose = () => {
    video.pause();
    sessionStorage.setItem(
      "demo-video",
      String(video.ended ? 0 : video.currentTime),
    );
    document
      .querySelector("form.kf")
      ?.dispatchEvent(new Event("demo-position"));
    player.remove();
  };
  player.showModal();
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

let originPage: { url: string; lesson: string; label: string } | undefined;
document.addEventListener(
  "click",
  (event) => {
    if (
      !(event.target instanceof Element) ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const link = event.target.closest<HTMLAnchorElement>(
      ".kp a[href*='/lessons/']",
    );
    if (link && !link.closest(".course-library"))
      originPage = {
        url: location.href,
        lesson: link.pathname,
        label: document.querySelector(".kp h1")?.textContent || "Знания",
      };
  },
  true,
);
// Keep the original links and action elements so their routing and handlers survive.
function mountPageHeading() {
  const main = document.querySelector(".app:not(.solo) > .main");
  const title = main?.querySelector<HTMLElement>(
    ".view :is(.page,.lpad) h1.h1",
  );
  if (
    !main ||
    !title ||
    title.closest(".course-summary,.object-heading,.authw,.pform,.pstat")
  )
    return;
  const source =
    main.querySelector(".course-path,.lhead") ??
    main.querySelector(":scope > .bars > .cbar");
  const back =
    source?.querySelector<HTMLAnchorElement>("a.tosrc[data-back]") ??
    source?.querySelector<HTMLAnchorElement>("a[data-back]");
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
  if (source.matches(".lhead")) {
    // When the lesson was opened from another section, keep the course link too.
    main.querySelectorAll(".lbar .tocourse").forEach((link) => link.remove());
    const programme = main.querySelector(".lbar .lpr");
    if (programme) {
      programme.setAttribute("aria-label", "Программа курса");
      heading.append(programme);
    }
    const actions = main.querySelector(".lpad .acts:not(.end)");
    if (actions) heading.after(actions);
  } else {
    heading.append(...source.children);
  }
  if (!source.childElementCount) source.remove();
}
function mountLibrary() {
  if (originPage?.lesson === location.pathname) {
    const origin = originPage;
    for (const link of document.querySelectorAll<HTMLAnchorElement>(
      ".lhead .tocourse, .bars .cbar .back-link",
    )) {
      const back = link.classList.contains("tocourse")
        ? (link.cloneNode(true) as HTMLAnchorElement)
        : link;
      if (back !== link) link.before(back);
      back.setAttribute("data-return", "");
      back.href = origin.url;
      back.replaceChildren(...back.querySelectorAll("svg"), origin.label);
      back.onclick = (e) => {
        if (!e.metaKey && !e.ctrlKey && !e.shiftKey) {
          e.preventDefault();
          history.back();
        }
      };
    }
  }
  originPage = undefined;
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
        const rect = trigger.getBoundingClientRect();
        const above = rect.top - 90,
          below = innerHeight - rect.bottom - (innerWidth < 960 ? 92 : 20);
        const flip = below < menu.scrollHeight && above > below;
        menu.style.maxHeight =
          Math.max(80, Math.min(340, flip ? above : below)) + "px";
        menu.style.left =
          Math.max(
            10,
            Math.min(
              rect.right - menu.offsetWidth,
              innerWidth - menu.offsetWidth - 10,
            ),
          ) + "px";
        menu.style.top =
          (flip ? rect.top - 8 - menu.offsetHeight : rect.bottom + 8) + "px";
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
  const shelf = document.querySelector<HTMLElement>(".kf-sets");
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
  function showPosition() {
    const art = results!.querySelector("[data-demo] .kc-art");
    if (!art) return;
    art.querySelector("progress")?.remove();
    const position = Number(sessionStorage.getItem("demo-video"));
    if (position > 0) {
      const progress = document.createElement("progress");
      progress.max = 8;
      progress.value = position;
      progress.setAttribute("aria-label", "Просмотрено");
      art.append(progress);
    }
  }
  showPosition();
  updateShelf();
  function sync() {
    keepViewport();
    for (const button of chips)
      button.setAttribute(
        "aria-pressed",
        String(
          controls.find((c) => c.name === button.dataset.key)?.value ===
            button.value,
        ),
      );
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
  const inspecting = !!document.querySelector(
    "[data-view-switch]:not([data-view-switch=''])",
  );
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
    if (inspecting) {
      if (Number(sessionStorage.getItem("demo-video")) > 0)
        url.searchParams.set("demoStarted", "1");
      timer = window.setTimeout(() => location.assign(url), delay);
      return;
    }
    const fragment = new URL(url);
    fragment.searchParams.set("fragment", "results");
    if (Number(sessionStorage.getItem("demo-video")) > 0)
      fragment.searchParams.set("demoStarted", "1");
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
        showPosition();
        results!.dataset.count = next.dataset.count ?? "";
        output.textContent = results!.dataset.count;
        url.searchParams.set("tools", root.dataset.tools ?? "A");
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
  const started = () =>
    controls.some((c) => c.name === "state" && c.value === "started");
  form.addEventListener("demo-position", () => {
    if (started()) refresh();
    else showPosition();
  });
  if (
    !inspecting &&
    started() &&
    Number(sessionStorage.getItem("demo-video")) > 0
  )
    refresh();
  form.closest(".kp")!.addEventListener("bookmark-change", (e) => {
    const label = document.querySelector(
      'a[href="/courses/library?filter=saved"] .fm-label',
    );
    if (label && e.target instanceof HTMLButtonElement) {
      const node =
        label.parentElement!.querySelector(".fmc") ??
        document.createElement("span");
      node.className = "fmc";
      const count =
        Number(node.textContent || 0) +
        (e.target.getAttribute("aria-pressed") === "true" ? 1 : -1);
      node.textContent = count > 0 ? String(count) : "";
      label.after(node);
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
      select.value = button.value;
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

const switcher =
  document.querySelector<HTMLDetailsElement>("[data-view-switch]");
if (switcher) {
  const active = switcher.dataset.viewSwitch;
  const updateChoices = () => {
    switcher.hidden = !readerPath(location.pathname);
    if (switcher.hidden) {
      switcher.open = false;
      return;
    }
    for (const link of switcher.querySelectorAll<HTMLAnchorElement>(
      "[data-view-choice]",
    )) {
      const url = new URL(location.href);
      const choice = link.dataset.viewChoice;
      if (choice) url.searchParams.set("viewAs", choice);
      else url.searchParams.delete("viewAs");
      link.href = url.href;
    }
  };
  updateChoices();
  switcher.addEventListener("toggle", updateChoices);
  document.addEventListener("cabinet:visit", updateChoices);
  document.addEventListener("click", (event) => {
    if (event.target instanceof Node && !switcher.contains(event.target))
      switcher.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && switcher.open) {
      switcher.open = false;
      switcher.querySelector("summary")?.focus();
    }
  });
  if (active) {
    const decorate = (link: HTMLAnchorElement) => {
      if (link.closest("[data-view-switch]")) return;
      if (
        link.closest(".prose") &&
        (link.getAttribute("href")?.startsWith("#") ||
          (link.origin !== location.origin && /^https?:$/.test(link.protocol)))
      )
        return;
      const url = new URL(link.href);
      if (url.origin === location.origin && readerPath(url.pathname)) {
        url.searchParams.set("viewAs", active);
        link.href = url.href;
      } else {
        link.removeAttribute("href");
        link.setAttribute("aria-disabled", "true");
      }
    };
    document.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(decorate);
    document
      .querySelectorAll("template")
      .forEach((t) =>
        t.content
          .querySelectorAll<HTMLAnchorElement>("a[href]")
          .forEach(decorate),
      );
    document
      .querySelectorAll<HTMLButtonElement>(
        "form:not(.kf) button,form:not(.kf) input,[data-telegram-login],[data-bookmark],[data-reminder],[data-completed],[data-share],#signed-in button:not([data-theme-choice])",
      )
      .forEach((button) => {
        button.disabled = true;
        button.title = "Только просмотр";
      });
  }
}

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
    for (const link of prose.querySelectorAll<HTMLAnchorElement>(
      'a[href^="#t="]',
    )) {
      const chapter = chapters.find(
        (b) => b.dataset.seek === link.hash.slice(3),
      );
      if (chapter)
        link.onclick = (event) => {
          event.preventDefault();
          chapter.click();
        };
    }
    let active: HTMLButtonElement | undefined;
    function highlight(seconds: number) {
      const current = [...chapters]
        .reverse()
        .find((item) => Number(item.dataset.seek) <= seconds);
      if (current === active) return;
      active?.removeAttribute("aria-current");
      current?.setAttribute("aria-current", "time");
      active = current;
    }
    video.ontimeupdate = () => highlight(video.currentTime);
    for (const button of chapters) {
      button.onclick = () => {
        video.currentTime = Number(button.dataset.seek);
        void video.play().catch(() => {
          if (video.error && error) error.hidden = false;
        });
        const bounds = video.getBoundingClientRect();
        if (bounds.top < 78 || bounds.bottom > innerHeight)
          video.scrollIntoView({ block: "center" });
      };
    }
  }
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
      const full = image.cloneNode() as HTMLImageElement;
      full.src = image.currentSrc || image.src;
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
  for (const pre of prose.querySelectorAll("pre")) {
    if (pre.parentElement?.classList.contains("reading-code")) continue;
    const wrap = document.createElement("div");
    wrap.className = "reading-code";
    const copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Копировать";
    copy.setAttribute("aria-live", "polite");
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(pre.textContent || "");
        copy.textContent = "Скопировано";
      } catch {
        copy.textContent = "Не удалось скопировать";
      }
      window.setTimeout(() => {
        copy.textContent = "Копировать";
      }, 2000);
    };
    pre.replaceWith(wrap);
    wrap.append(copy, pre);
  }
  for (const link of prose.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (link.origin !== location.origin) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  }
}
mountReadingTools();
document.addEventListener("cabinet:visit", mountReadingTools);
