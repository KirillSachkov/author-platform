import { saveAnnotationDrafts } from "./lesson-draft.js";
import { parseCommandSuccess } from "../../packages/contracts/command-reply.js";
import type {
  Guide,
  GuideCommand,
} from "../../packages/contracts/club-guides.js";
import type { MaterialCommand } from "../../packages/contracts/materials.js";

const note =
  document.querySelector("[data-editor-status]") ??
  document.querySelector('[role="status"]');
async function call(command: MaterialCommand) {
  const reply = await fetch("/api/v1/materials", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  if (reply.status === 409) {
    if (command.action === "rename")
      throw new Error(
        "Черновик уже изменился. Обнови страницу и проверь название.",
      );
    location.reload();
    throw new Error("Сохранён конфликт версий.");
  }
  if (!reply.ok)
    throw new Error(
      reply.status === 403 || reply.status === 401
        ? "Доступ к черновику закрыт."
        : "Не удалось сохранить. Проверь поля блока и повтори.",
    );
  return parseCommandSuccess("material", command.action, await reply.json());
}
async function save(form: HTMLFormElement, reload = true) {
  const data = new FormData(form);
  const field = (name: string) => {
    const value = data.get(name);
    return typeof value === "string" ? value : "";
  };
  if (form.hasAttribute("data-create")) {
    const result = await call({ action: "create", title: field("title") });
    if (typeof result.id === "string")
      location.assign("/author/materials/" + encodeURIComponent(result.id));
    return;
  }
  const materialId = form.dataset.material ?? "";
  if (form.hasAttribute("data-rename")) {
    await call({
      action: "rename",
      materialId,
      title: field("title"),
      version: Number(form.dataset.version),
    });
    if (reload) location.reload();
    return;
  }
  if (form.hasAttribute("data-remove-resource")) {
    await call({
      action: "removeResource",
      materialId,
      blockId: form.dataset.block ?? "",
      version: Number(form.dataset.version),
    });
    location.reload();
    return;
  }
  if (form.dataset.before !== undefined) {
    await call({
      action: "move",
      materialId,
      blockId: form.dataset.block ?? "",
      beforeBlockId: form.dataset.before || null,
    });
    location.reload();
    return;
  }
  const kind = field("kind"),
    text = field("text");
  let body: Extract<MaterialCommand, { action: "edit" }>["body"];
  switch (kind) {
    case "video":
    case "diagram":
      body = { kind, text };
      break;
    case "interactive":
      body = { kind, text, answer: field("answer") };
      break;
    case "clubComponent": {
      const [bundleId, componentId] = field("component").split("/");
      if (!bundleId || !componentId)
        throw new Error("Выбери опубликованный компонент.");
      body = { kind, text, bundleId, componentId };
      break;
    }
    case "resource":
      if (!field("resourceId"))
        throw new Error("Выбери опубликованный инструмент.");
      body = { kind, text, resourceId: field("resourceId") };
      break;
    case "reference":
      body = { kind, text, target: field("target") };
      break;
    case "file":
    case "image": {
      let assetId = form.dataset.asset ?? "";
      const file = data.get(kind === "image" ? "file" : "attachment");
      if (file instanceof File && file.size) {
        if (file.size > 2100000) throw new Error("Выбери файл до 2 МБ.");
        const mime = kind === "file" ? "application/octet-stream" : file.type;
        if (
          mime !== "image/png" &&
          mime !== "image/jpeg" &&
          mime !== "image/webp" &&
          mime !== "image/svg+xml" &&
          mime !== "application/octet-stream"
        )
          throw new Error("Выбери PNG, JPEG, WebP или SVG.");
        const bytes = new Uint8Array(await file.arrayBuffer());
        const result = await call({
          action: "upload",
          materialId,
          mime,
          data: btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join("")),
        });
        if (typeof result.assetId !== "string")
          throw new Error("Не удалось загрузить файл.");
        assetId = result.assetId;
      }
      if (!assetId) throw new Error("Выбери файл.");
      body =
        kind === "image" && form.dataset.portrait
          ? { kind, text, assetId, portraitAssetId: form.dataset.portrait }
          : { kind, text, assetId };
      if (body.kind === "image" && data.has("cover")) body.cover = true;
      break;
    }
    default: {
      const style = field("style");
      body = {
        kind: "text",
        text,
        style:
          style === "step" ||
          style === "markdown" ||
          style === "formatted" ||
          style === "heading" ||
          style === "quote"
            ? style
            : "paragraph",
      };
    }
  }
  const blockId = form.dataset.block;
  await call(
    blockId
      ? {
          action: "edit",
          materialId,
          blockId,
          version: Number(form.dataset.version),
          body,
        }
      : {
          action: "append",
          materialId,
          body,
          ...((kind === "resource" || kind === "clubComponent") &&
          form.dataset.afterVideo
            ? { afterVideoId: form.dataset.afterVideo }
            : {}),
        },
  );
  if (reload) location.reload();
}
for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-material],form[data-create]",
)) {
  const select = form.querySelector<HTMLSelectElement>('select[name="kind"]');
  const picker = form.querySelector<HTMLElement>("[data-placement]");
  const choices = picker?.querySelector("select");
  const search = picker?.querySelector("input");
  let selected = picker?.dataset.placement;
  choices?.addEventListener("change", () => {
    selected = choices.value;
  });
  function fill() {
    const template =
      document.querySelector<HTMLTemplateElement>("#resource-choices");
    if (!choices || !template) return;
    const query = search?.value.trim().toLowerCase() ?? "";
    const options = [...template.content.querySelectorAll("option")]
      .filter((o) => o.text.toLowerCase().includes(query))
      .map(
        (o) =>
          new Option(
            o.text,
            o.value,
            o.value === picker?.dataset.placement,
            o.value === selected,
          ),
      );
    const empty = !options.some((o) => o.selected);
    choices.replaceChildren(
      new Option(
        options.length ? "Выбери инструмент" : "Нет подходящих инструментов",
        "",
        !options.some((o) => o.defaultSelected),
        empty,
      ),
      ...options,
    );
  }
  search?.addEventListener("input", fill);
  const component = form.querySelector<HTMLSelectElement>('[name="component"]');
  function fields() {
    if (component) {
      component.required = select?.value === "clubComponent";
      const source =
        document.querySelector<HTMLTemplateElement>("#component-choices");
      if (component.required && source && !component.options.length) {
        const current =
          component.closest<HTMLElement>("[data-component]")?.dataset.component;
        const options = source.content.querySelectorAll("option");
        component.replaceChildren(
          ...[...options].map(
            (o) =>
              new Option(
                o.text,
                o.value,
                o.value === current,
                o.value === current,
              ),
          ),
        );
      }
    }
    if (choices) {
      choices.required = select?.value === "resource";
      if (choices.required && !choices.options.length) fill();
      const label = form
        .querySelector('[name="text"]')
        ?.closest("label")
        ?.querySelector(".flab");
      if (label)
        label.textContent = choices.required
          ? "Как использовать инструмент"
          : component?.required
            ? "Пояснение для участников клуба"
            : "Текст или подпись";
    }
    const hint = form.querySelector<HTMLElement>("[data-format-help]");
    if (hint)
      hint.hidden =
        form.querySelector<HTMLSelectElement>('select[name="style"]')?.value !==
        "formatted";
    for (const label of form.querySelectorAll<HTMLElement>("[data-kind]"))
      label.hidden = label.dataset.kind !== select?.value;
  }
  fields();
  form.addEventListener("change", fields);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button) button.disabled = true;
    if (note) note.textContent = "Сохранение…";
    void save(form).catch((error: unknown) => {
      if (note)
        note.textContent =
          error instanceof Error ? error.message : "Не удалось сохранить.";
      if (button) button.disabled = false;
    });
  });
}

function report(error: unknown) {
  if (note)
    note.textContent =
      error instanceof Error ? error.message : "Не удалось сохранить.";
}
// The toolbar opens the new block's form with its kind already chosen.
const added = document.getElementById("new-block");
for (const tool of document.querySelectorAll<HTMLElement>("[data-add-block]"))
  tool.addEventListener("click", () => {
    const form = added?.querySelector("form");
    const kind = form?.querySelector<HTMLSelectElement>('[name="kind"]');
    if (!added || !form || !kind) return;
    const [value = "text", style] = (tool.dataset.addBlock ?? "").split(":");
    kind.value = value;
    form.dataset.afterVideo = tool.dataset.afterVideo ?? "";
    const notice = form.querySelector("[data-placement] .fine");
    if (notice)
      notice.firstChild!.textContent = tool.dataset.afterVideo
        ? "Под выбранным видео. Карточку увидят все читатели. "
        : "В конце материала. Карточку увидят все читатели. ";
    const styles = form.querySelector<HTMLSelectElement>('[name="style"]');
    if (styles && style) styles.value = style;
    kind.dispatchEvent(new Event("change", { bubbles: true }));
    added.hidden = false;
    for (const button of document.querySelectorAll('[data-toggle="new-block"]'))
      button.setAttribute("aria-expanded", "true");
    added.scrollIntoView({ block: "nearest" });
    form
      .querySelector<HTMLElement>(
        value === "resource"
          ? "[data-resource-search]"
          : value === "clubComponent"
            ? '[name="component"]'
            : '[name="text"]',
      )
      ?.focus();
  });
// Saves every changed form of the draft before one reload.
const draftButton =
  document.querySelector<HTMLButtonElement>("[data-save-draft]");
draftButton?.addEventListener("click", () => {
  const changed = [
    ...document.querySelectorAll<HTMLFormElement>(
      "form[data-rename],form.blockform",
    ),
  ].filter((form) =>
    [...form.elements].some((e) =>
      e instanceof HTMLTextAreaElement
        ? e.value !== e.defaultValue
        : e instanceof HTMLInputElement
          ? e.type === "search"
            ? false
            : e.type === "checkbox"
              ? e.checked !== e.defaultChecked
              : e.value !== e.defaultValue
          : e instanceof HTMLSelectElement &&
            form.dataset.block !== "" &&
            [...e.options].some((o) => o.selected !== o.defaultSelected),
    ),
  );
  if (changed.some((form) => !form.reportValidity())) return;
  draftButton.disabled = true;
  // Release the old cover before assigning one earlier on the page.
  const assigning = (form: HTMLFormElement) => {
    const cover = form.querySelector<HTMLInputElement>('input[name="cover"]');
    return Number(cover?.checked && !cover.defaultChecked);
  };
  changed.sort((a, b) => assigning(a) - assigning(b));
  // The name carries the edition's version, so it goes before the blocks.
  changed
    .reduce(
      (done, form) => done.then(() => save(form, false)),
      Promise.resolve(),
    )
    .then(saveAnnotationDrafts)
    .then(() => {
      if (changed.length) location.reload();
      else if (note) note.textContent = "Черновик сохранён.";
    })
    .catch(report)
    .finally(() => {
      draftButton.disabled = false;
    });
});
async function guides(command: GuideCommand): Promise<unknown> {
  const reply = await fetch("/api/v1/courses/club/guides", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  if (!reply.ok) throw new Error("Не удалось сохранить изменение.");
  return reply.json();
}
const chips = [...document.querySelectorAll<HTMLButtonElement>("[data-topic]")];
for (const chip of chips)
  chip.addEventListener("click", () => {
    const on = chip.getAttribute("aria-pressed") !== "true";
    guides({
      action: "categorize",
      ids: [chip.dataset.material ?? ""],
      category: on ? (chip.dataset.topic ?? null) : null,
    })
      .then(() => {
        for (const other of chips) {
          const pressed = other === chip && on;
          other.classList.toggle("on", pressed);
          other.setAttribute("aria-pressed", String(pressed));
        }
        if (note) note.textContent = on ? "Тема сохранена." : "Тема снята.";
      })
      .catch(report);
  });
const collection = document.querySelector<HTMLSelectElement>(
  "[data-add-collection]",
);
collection?.addEventListener("change", () => {
  const id = collection.value;
  const material = collection.dataset.addCollection ?? "";
  if (!id) return;
  void guides({ action: "list" })
    .then(async (workspace) => {
      const guide = (workspace as { guides: Guide[] }).guides.find(
        (g) => g.id === id,
      );
      if (!guide) throw new Error("Подборка не найдена.");
      const { title, sections } = guide.draft;
      if (sections.some((s) => s.steps.some((t) => t.id === material)))
        return "Материал уже в подборке.";
      if (!sections.length) sections.push({ title, steps: [] });
      sections.at(-1)!.steps.push({ kind: "material", id: material });
      await guides({
        action: "save",
        id,
        version: guide.version,
        draft: { title, sections },
      });
      return "Материал добавлен в черновик подборки.";
    })
    .then((text) => {
      if (note) note.textContent = text;
    })
    .catch(report);
});
