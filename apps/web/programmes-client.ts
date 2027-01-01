import { saveAnnotationDrafts } from "./lesson-draft.js";
import {
  announcementPlan,
  parseCommandSuccess,
} from "../../packages/contracts/command-reply.js";
import type {
  Cover,
  Outline,
  ProgrammeCommand,
} from "../../packages/contracts/programmes.js";
import { carryByTouch } from "./reorder.js";
const editor = document.querySelector<HTMLElement>("#editor");
const root = editor?.querySelector<HTMLElement>('[data-list="root"]');
const confirmed = root?.cloneNode(true);
const courseId = editor?.dataset.course ?? "";
const version = Number(editor?.dataset.version);
const status =
  document.querySelector("[data-editor-status]") ??
  document.querySelector('[role="status"]');
let busy = false;
const cover: Cover[] = ["first", "sound", "light", "free"];
function submit(command: ProgrammeCommand) {
  send(command).catch(() => {
    if (status) status.textContent = "Не удалось сохранить.";
  });
}
async function post(command: ProgrammeCommand): Promise<unknown> {
  const reply = await fetch("/api/v1/courses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  if (!reply.ok) throw new Error("Не удалось сохранить изменение.");
  return reply.json();
}
// Puts a lesson into a module of the current draft. A page without the outline
// reads it first.
async function settle(material: string, module: string, owner = courseId) {
  const { course } = (await post({ action: "read", courseId: owner })) as {
    course: { version: number; entries: Outline };
  };
  let moved: Extract<Outline[number], { materialId: string }> | undefined;
  const rest = course.entries.flatMap((entry): Outline => {
    if ("lessons" in entry) {
      const lessons = entry.lessons.filter((l) => {
        if (moved || l.materialId !== material) return true;
        moved = l;
        return false;
      });
      return [{ ...entry, lessons }];
    }
    if (moved || entry.materialId !== material) return [entry];
    moved = entry;
    return [];
  });
  if (!moved) throw new Error("Урок не найден в программе.");
  if (
    module !== "root" &&
    !rest.some((entry) => "lessons" in entry && entry.id === module)
  )
    throw new Error("Модуль удалён. Обнови страницу.");
  const lesson = moved;
  await post({
    action: "save",
    courseId: owner,
    version: course.version,
    entries:
      module === "root"
        ? [...rest, lesson]
        : rest.map((entry) =>
            "lessons" in entry && entry.id === module
              ? { ...entry, lessons: [...entry.lessons, lesson] }
              : entry,
          ),
  });
}
async function send(command: ProgrammeCommand) {
  if (busy) return;
  busy = true;
  try {
    const reply = await fetch("/api/v1/courses", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command),
    });
    if (!reply.ok) {
      if (
        (command.action === "reviewAnnouncement" ||
          command.action === "announce") &&
        reply.status === 409
      ) {
        resetNews();
        throw Error(
          "Получатели или объявление изменились. Проверь отправку заново.",
        );
      }
      const failure: unknown = await reply.json().catch(() => null);
      if (
        failure &&
        typeof failure === "object" &&
        "error" in failure &&
        failure.error === "confirm_public_resources"
      )
        throw new Error(
          "Открой урок и подтверди показ инструментов гостям перед публикацией.",
        );
      if (
        failure &&
        typeof failure === "object" &&
        "error" in failure &&
        failure.error === "embed_privacy_unconfirmed"
      )
        throw new Error(
          "Изменение сохранено на платформе. Настройки внешнего плеера ещё не подтверждены. Обнови страницу и повтори сверку с Kinescope.",
        );
      if (
        failure &&
        typeof failure === "object" &&
        "error" in failure &&
        failure.error === "viewer_session_unverified"
      )
        throw new Error(
          "Закрытый видеоурок нельзя опубликовать. Проверь готовность записи и настройки DRM в Kinescope.",
        );
      throw new Error(
        reply.status === 409
          ? "Публикация или сохранение отклонены. Обнови страницу, проверь версию, конфликты и готовность видео."
          : "Не удалось сохранить изменение.",
      );
    }
    const result = parseCommandSuccess(
      "programme",
      command.action,
      await reply.json(),
    );
    if (command.action === "reviewAnnouncement") {
      busy = false;
      showNewsReview(command, announcementPlan.parse(result));
      return;
    }
    if (
      command.action === "addLesson" &&
      typeof result.materialId === "string"
    ) {
      location.assign(
        "/author/courses/" +
          encodeURIComponent(courseId) +
          "/lessons/" +
          encodeURIComponent(result.materialId),
      );
      return;
    }
    if (command.action === "announce" && typeof result.id === "string") {
      if (command.publish) location.assign("/author/announcements/new");
      else {
        if (status) status.textContent = "Сообщение поставлено в очередь.";
        document
          .querySelector<HTMLFormElement>("#announcement")
          ?.setAttribute("inert", "");
      }
      return;
    }
    if (command.action === "create" && typeof result.id === "string")
      location.assign("/author/courses/" + encodeURIComponent(result.id));
    else location.reload();
  } catch (e) {
    busy = command.action === "save";
    if (busy && editor) {
      if (root && confirmed instanceof Element)
        root.replaceChildren(...Array.from(confirmed.childNodes));
      editor.inert = true;
      const reload = document.createElement("a");
      reload.href = location.href;
      reload.textContent = "Загрузить сохранённую программу";
      editor.after(reload);
    }
    if (status)
      status.textContent = e instanceof Error ? e.message : "Ошибка сохранения";
  }
}
function items(list: Element) {
  return Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-id]"));
}
function placement(el: HTMLElement) {
  return {
    id: el.dataset.id ?? "",
    materialId: el.dataset.material ?? "",
    ...(el.querySelector("[data-optional]:checked") ? { optional: true } : {}),
  };
}
function entries(): Outline {
  return root
    ? items(root).map((el) =>
        el.dataset.title
          ? {
              id: el.dataset.id ?? "",
              title: el.dataset.title,
              lessons: items(el.querySelector("[data-list]") ?? el).map(
                placement,
              ),
            }
          : placement(el),
      )
    : [];
}
function save(outline = entries()) {
  submit({ action: "save", courseId, version, entries: outline });
}
function form(id: string, apply: (data: FormData) => void) {
  document
    .querySelector<HTMLFormElement>("#" + id)
    ?.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!busy && e.currentTarget instanceof HTMLFormElement)
        apply(new FormData(e.currentTarget));
    });
}
form("rename-programme", (d) =>
  submit({ action: "rename", courseId, version, title: field(d, "title") }),
);
form("create-course", (d) =>
  submit({ action: "create", title: field(d, "title") }),
);
form("add-module", (d) =>
  save([
    ...entries(),
    { id: crypto.randomUUID(), title: field(d, "title"), lessons: [] },
  ]),
);
form("add-lesson", (d) => {
  const lesson = {
    id: crypto.randomUUID(),
    materialId: field(d, "materialId"),
  };
  const module = field(d, "destination");
  const outline = entries();
  const inside = outline.find((e) => "lessons" in e && e.id === module);
  if (inside && "lessons" in inside) inside.lessons.push(lesson);
  else outline.push(lesson);
  save(outline);
});
for (const button of document.querySelectorAll<HTMLElement>("[data-cover]"))
  button.addEventListener("click", () => {
    const picked = cover.find((name) => name === button.dataset.cover);
    if (!busy && picked)
      submit({ action: "cover", courseId, version, cover: picked });
  });
const moduleSelect = document.querySelector<HTMLSelectElement>(
  "[data-lesson-module]",
);
moduleSelect?.addEventListener("change", () => {
  if (busy) return;
  busy = true;
  settle(
    moduleSelect.dataset.lessonModule ?? "",
    moduleSelect.value,
    moduleSelect.dataset.course,
  )
    .then(() => {
      if (status) status.textContent = "Модуль изменён.";
    })
    .catch((e: unknown) => {
      if (status)
        status.textContent =
          e instanceof Error ? e.message : "Не удалось сохранить.";
    })
    .finally(() => {
      busy = false;
    });
});
document
  .querySelector("#publish-programme")
  ?.addEventListener("click", () =>
    submit({ action: "publishProgramme", courseId, version }),
  );
document.querySelector("#select-drafts")?.addEventListener("click", () => {
  for (const lesson of document.querySelectorAll<HTMLInputElement>(
    "[data-release][data-changed]",
  ))
    lesson.checked = true;
});
document.querySelector("#publish-lessons")?.addEventListener("click", () => {
  const selected = new Map<string, number>();
  for (const el of document.querySelectorAll<HTMLElement>(
    "[data-release]:checked",
  ))
    selected.set(
      el.closest<HTMLElement>("[data-material]")?.dataset.material ?? "",
      Number(el.dataset.version),
    );
  if (selected.size)
    submit({
      action: "publishLessons",
      lessons: Array.from(selected, ([materialId, version]) => ({
        materialId,
        version,
      })),
    });
  else if (status) status.textContent = "Выбери уроки для выпуска.";
});
root?.addEventListener("click", (e) => {
  if (busy || !(e.target instanceof HTMLButtonElement)) return;
  const item = e.target.closest<HTMLElement>("[data-id]");
  if (!item) return;
  if (e.target.hasAttribute("data-remove")) item.remove();
  else if (e.target.hasAttribute("data-up") && item.previousElementSibling)
    item.previousElementSibling.before(item);
  else if (e.target.hasAttribute("data-down") && item.nextElementSibling)
    item.nextElementSibling.after(item);
  else return;
  save();
});
root?.addEventListener("change", (e) => {
  if (
    !busy &&
    e.target instanceof HTMLInputElement &&
    e.target.hasAttribute("data-optional")
  )
    return save();
  if (busy || !(e.target instanceof HTMLSelectElement)) return;
  const item = e.target.closest<HTMLElement>("[data-material]");
  const destination = e.target.value;
  const list = Array.from(
    document.querySelectorAll<HTMLElement>("[data-list]"),
  ).find((l) => l.dataset.list === destination);
  if (list && item) {
    list.append(item);
    save();
  }
});
root?.addEventListener("keydown", (e) => {
  if (busy || !(e.target instanceof HTMLElement)) return;
  if (!e.target.hasAttribute("data-handle")) return;
  const item = e.target.closest<HTMLElement>("[data-id]");
  if (e.key === "ArrowUp" && item?.previousElementSibling)
    item.previousElementSibling.before(item);
  else if (e.key === "ArrowDown" && item?.nextElementSibling)
    item.nextElementSibling.after(item);
  else return;
  e.preventDefault();
  try {
    sessionStorage.setItem("moved-handle", item.dataset.id ?? "");
  } catch {
    // Browser storage may be disabled.
  }
  save();
});
// The page is drawn again after a move; the keyboard stays on the moved row.
let moved: string | null = null;
try {
  moved = sessionStorage.getItem("moved-handle");
  sessionStorage.removeItem("moved-handle");
} catch {
  // Browser storage may be disabled.
}
if (moved && root) {
  root
    .querySelector<HTMLElement>(
      `[data-id="${CSS.escape(moved)}"] [data-handle]`,
    )
    ?.focus();
}
let dragging: HTMLElement | null = null;
function lift(row: HTMLElement | null) {
  dragging = row;
  row?.classList.add("drag");
}
function release() {
  dragging?.classList.remove("drag");
  mark(null);
  dragging = null;
}
interface Place {
  list: Element;
  before: Element | null;
}
function beside(list: Element, y: number): Place {
  const before = items(list).find((row) => {
    const box = row.getBoundingClientRect();
    return y < box.top + box.height / 2;
  });
  return { list, before: before ?? null };
}
// Where the held row lands: before the first row with its middle below the pointer.
// A module stays among the modules; a lesson also enters a module below its heading.
function place(target: Element | null, y: number): Place | null {
  if (!root || !dragging || !target || !root.contains(target)) return null;
  if (dragging.dataset.title) return beside(root, y);
  const over = target.closest<HTMLElement>("[data-id]");
  if (!over?.parentElement) return beside(root, y);
  const inside = over.querySelector(":scope > [data-list]");
  if (!inside) return beside(over.parentElement, y);
  return y < inside.getBoundingClientRect().top
    ? { list: over.parentElement, before: over }
    : beside(inside, y);
}
// A line before the next row, after the last one, or at an empty list.
function mark(to: Place | null) {
  for (const over of document.querySelectorAll(".over"))
    over.classList.remove("over", "end");
  if (!to) return;
  const row = to.before ?? to.list.lastElementChild ?? to.list;
  if (row === dragging || to.before?.previousElementSibling === dragging)
    return;
  row.classList.add("over");
  row.classList.toggle("end", !to.before && row !== to.list);
}
function drop(to: Place | null) {
  if (busy || !dragging || !to || to.before === dragging) return;
  if (
    dragging.parentElement === to.list &&
    dragging.nextElementSibling === to.before
  )
    return;
  to.list.insertBefore(dragging, to.before);
  save();
}
root?.addEventListener("dragstart", (e) => {
  if (e.target instanceof HTMLElement) {
    lift(e.target.closest<HTMLElement>("[draggable]"));
    e.dataTransfer?.setData("text/plain", dragging?.dataset.id ?? "");
  }
});
root?.addEventListener("dragend", release);
root?.addEventListener("dragover", (e) => {
  e.preventDefault();
  mark(place(e.target instanceof Element ? e.target : null, e.clientY));
});
root?.addEventListener("drop", (e) => {
  e.preventDefault();
  drop(place(e.target instanceof Element ? e.target : null, e.clientY));
});
if (root)
  carryByTouch(root, "[data-handle]", {
    lift: (handle) => {
      if (busy) return false;
      lift(handle.closest<HTMLElement>("[data-id]"));
      return dragging !== null;
    },
    over: (target, y) => mark(place(target, y)),
    drop: (target, y) => drop(place(target, y)),
    release,
  });

const releaseForm = document.querySelector<HTMLFormElement>("#release-lesson");
const guestNotice = releaseForm?.querySelector<HTMLElement>("[data-guests]");
if (guestNotice && releaseForm) {
  const confirm = guestNotice.querySelector("input")!;
  function audience() {
    const open = releaseForm?.querySelector<HTMLInputElement>(
      '[name="open"]:checked',
    );
    guestNotice!.hidden = !!open && open.value !== "1";
    confirm.required = !guestNotice!.hidden;
    if (!confirm.required) confirm.checked = false;
  }
  releaseForm.addEventListener("change", audience);
  audience();
}
if (releaseForm)
  form("release-lesson", (data) => {
    void saveAnnotationDrafts()
      .then(() =>
        submit({
          ...(data.has("notifyReaders") ? { notifyReaders: true } : {}),
          action: "publishLessons",
          lessons: [
            {
              ...(data.has("showResourcesToGuests")
                ? { showResourcesToGuests: true }
                : {}),
              materialId: releaseForm.dataset.materialId ?? "",
              version: Number(releaseForm.dataset.version),
              ...(data.get("open") !== "1"
                ? {}
                : {
                    visibility: {
                      open: true,
                      expectedGeneration: Number(
                        releaseForm.dataset.generation,
                      ),
                    },
                  }),
            },
          ],
        }),
      )
      .catch((error: unknown) => {
        if (status)
          status.textContent =
            error instanceof Error
              ? error.message
              : "Не удалось сохранить разметку.";
      });
  });

const syncForm = document.querySelector<HTMLFormElement>("#sync-video-privacy");
if (syncForm)
  form("sync-video-privacy", () =>
    submit({
      action: "syncVideoPrivacy",
      materialId: syncForm.dataset.materialId ?? "",
    }),
  );

const closeForm = document.querySelector<HTMLFormElement>("#close-lesson");
if (closeForm)
  form("close-lesson", () =>
    submit({
      action: "publishLessons",
      lessons: [
        {
          materialId: closeForm.dataset.materialId ?? "",
          version: Number(closeForm.dataset.version),
          visibility: {
            open: false,
            expectedGeneration: Number(closeForm.dataset.generation),
          },
        },
      ],
    }),
  );

function field(data: FormData, name: string) {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}

document
  .querySelector<HTMLFormElement>("#new-lesson")
  ?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!(event.currentTarget instanceof HTMLFormElement)) return;
    const data = new FormData(event.currentTarget);
    const destination = field(data, "destination");
    submit({
      action: "addLesson",
      courseId,
      version,
      title: field(data, "title"),
      text: field(data, "text"),
      publish: event.submitter?.hasAttribute("data-publish") ?? false,
      ...(destination && destination !== "root"
        ? { moduleId: destination }
        : {}),
    });
  });

const announcementForm =
  document.querySelector<HTMLFormElement>("#announcement");
let operationId = crypto.randomUUID();
type NewsPlan = ReturnType<typeof announcementPlan.parse>;
let newsApproval: NewsPlan["approval"] | undefined;
const newsSubmit =
  announcementForm?.querySelector<HTMLButtonElement>("[data-news-submit]");
const newsCheck = announcementForm?.querySelector<HTMLInputElement>(
  "[data-news-consent]",
);
const newsReview =
  announcementForm?.querySelector<HTMLElement>("[data-news-review]");

function updateNewsAction() {
  if (!announcementForm || !newsSubmit) return;
  const notify = new FormData(announcementForm).has("notify");
  newsSubmit.disabled = Boolean(newsApproval && !newsCheck?.checked);
  newsSubmit.textContent = newsApproval
    ? "Подтвердить отправку"
    : notify
      ? "Проверить отправку"
      : "Закрепить";
}
function resetNews() {
  newsApproval = undefined;
  if (newsReview) newsReview.hidden = true;
  if (newsCheck) newsCheck.checked = false;
  updateNewsAction();
}
function showNewsReview(
  command: Extract<ProgrammeCommand, { action: "reviewAnnouncement" }>,
  plan: NewsPlan,
) {
  if (
    command.operationId !== operationId ||
    command.operationId !== plan.approval.id ||
    !newsReview ||
    !announcementForm
  )
    return;
  const text = newsReview.querySelector<HTMLElement>("[data-news-exact]")!;
  const recipient =
    "courseId" in command.audience
      ? "Курс · " +
        (announcementForm.querySelector<HTMLSelectElement>("[name=course]")
          ?.selectedOptions[0]?.textContent ?? command.audience.courseId)
      : "Клуб";
  text.textContent = [
    recipient + " · редакция 1",
    command.publish
      ? "Закрепить на главной и отправить в Telegram"
      : "Только в Telegram",
    "Адресатов в Telegram · " + plan.approval.audience,
    "",
    plan.body,
    ...(command.publish && command.link
      ? ["", "Ссылка в объявлении · " + command.link]
      : []),
  ].join("\n");
  newsApproval = plan.approval;
  newsReview.hidden = false;
  updateNewsAction();
  newsReview.scrollIntoView({ block: "center" });
}
announcementForm?.addEventListener("input", (event) => {
  if (event.target === newsCheck) {
    updateNewsAction();
    return;
  }
  operationId = crypto.randomUUID();
  resetNews();
});
announcementForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(announcementForm);
  const audience = field(data, "audience");
  const link = field(data, "link").trim();
  const publish = data.has("publish"),
    notify = data.has("notify");
  if (!publish && !notify) {
    if (status) status.textContent = "Выбери публикацию или доставку.";
    return;
  }
  const draft = {
    operationId,
    audience:
      audience === "club"
        ? { club: true as const }
        : { courseId: field(data, "course") },
    title: field(data, "title"),
    text: field(data, "text"),
    publish,
    ...(link ? { link } : {}),
  };
  if (!notify) submit({ action: "announce", ...draft, notify: false });
  else if (!newsApproval)
    submit({ action: "reviewAnnouncement", ...draft, notify: true });
  else if (newsCheck?.checked)
    submit({
      action: "announce",
      ...draft,
      notify: true,
      approval: newsApproval,
      confirmed: true,
    });
});

// The card on the board shows what the form will publish.
const newsPreview = document.querySelector<HTMLElement>("[data-news-preview]");
if (announcementForm && newsPreview) {
  const kinds = [
    ...document.querySelectorAll<HTMLTemplateElement>("[data-news-kind]"),
  ];
  const draw = () => {
    const data = new FormData(announcementForm);
    const link = field(data, "link").trim();
    const kind = link.startsWith("/courses/live")
      ? "/courses/live"
      : link.startsWith("/club/")
        ? "/club/collections"
        : link.startsWith("/") && link.includes("/lessons/")
          ? "/courses/id/lessons/id"
          : link.startsWith("/courses/")
            ? "/courses/id"
            : "";
    const template = kinds.find((k) => k.dataset.link === kind);
    if (!template) return;
    newsPreview.className = "ncard " + (template.dataset.newsKind ?? "");
    const kicker = document.createElement("span");
    kicker.className = "mono";
    kicker.textContent = template.dataset.kicker ?? "";
    const title = document.createElement("span");
    title.className = "nct";
    title.textContent = field(data, "title");
    newsPreview.replaceChildren(
      template.content.cloneNode(true),
      kicker,
      title,
    );
  };
  const target =
    announcementForm.querySelector<HTMLSelectElement>("[data-news-target]");
  const address =
    announcementForm.querySelector<HTMLInputElement>('[name="link"]');
  target?.addEventListener("change", () => {
    if (!address) return;
    address.hidden = target.value !== "other";
    address.value = target.value === "other" ? "" : target.value;
    draw();
  });
  announcementForm.addEventListener("input", draw);
  const preview = document.querySelector<HTMLElement>("[data-preview-panel]");
  preview?.addEventListener("editor-preview", () => {
    draw();
    preview
      .querySelector("[data-announcement-card]")
      ?.replaceChildren(newsPreview.cloneNode(true));
    const text = preview.querySelector("[data-announcement-text]");
    if (text) text.textContent = field(new FormData(announcementForm), "text");
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "[data-pin-news]",
  ))
    button.addEventListener("click", () => {
      submit({
        action: "pinAnnouncement",
        id: button.dataset.pinNews ?? "",
        pinned: button.dataset.pinned === "true",
      });
    });
  document.querySelector("[data-new-news]")?.addEventListener("click", () => {
    document
      .querySelector<HTMLButtonElement>('[data-edit-mode="edit"]')
      ?.click();
    announcementForm.querySelector<HTMLInputElement>('[name="title"]')?.focus();
  });
}
