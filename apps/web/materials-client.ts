import { parseCommandSuccess } from "../../packages/contracts/command-reply.js";
import type { MaterialCommand } from "../../packages/contracts/materials.js";

const note = document.querySelector('[role="status"]');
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
async function save(form: HTMLFormElement) {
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
          mime !== "application/octet-stream"
        )
          throw new Error("Выбери PNG, JPEG или WebP.");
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
      body = { kind, text, assetId };
      break;
    }
    default: {
      const style = field("style");
      body = {
        kind: "text",
        text,
        style:
          style === "formatted" || style === "heading" || style === "quote"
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
      : { action: "append", materialId, body },
  );
  location.reload();
}
for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-material],form[data-create]",
)) {
  const select = form.querySelector<HTMLSelectElement>('select[name="kind"]');
  function fields() {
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
