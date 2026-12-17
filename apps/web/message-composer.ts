import { messageEditor } from "./telegram-editor.js";
import {
  funnelMediaPath,
  type FunnelCommand,
} from "../../packages/contracts/funnels.js";
import {
  messageAsset,
  messageBody,
  mediaBytes,
  mediaName,
  type MessageBody,
  type MessageAsset,
} from "../../packages/contracts/communications.js";
import { telegramLink } from "../../packages/contracts/telegram-format.js";

type Request = (command: FunnelCommand) => Promise<Record<string, unknown>>;
export function showAttachment(row: HTMLElement, asset: MessageAsset) {
  const url = funnelMediaPath + asset.id;
  const link = document.createElement("a");
  link.className = "link";
  link.href = url;
  link.download = asset.name;
  link.textContent = asset.name + " · " + asset.bytes + " байт";
  if (asset.kind === "photo") {
    const image = document.createElement("img");
    image.src = url;
    image.alt = asset.name;
    row.append(image);
  }
  if (asset.kind === "video") {
    const video = document.createElement("video");
    video.controls = true;
    video.preload = "metadata";
    video.src = url;
    video.playsInline = true;
    row.append(video);
  }
  row.append(link);
}

function action(text: string, click: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn sm sec";
  button.textContent = text;
  button.onclick = click;
  return button;
}
function data(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Не удалось прочитать файл."));
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result.split(",")[1]!)
        : reject(new Error("Не удалось прочитать файл."));
    reader.readAsDataURL(file);
  });
}
function edit(label: string, field: string, value: string) {
  const row = document.createElement("label");
  row.className = "field";
  const title = document.createElement("span");
  title.className = "flab";
  title.textContent = label;
  const input = document.createElement("input");
  input.className = "inp";
  input.dataset[field] = "";
  input.value = value;
  if (field === "link") {
    input.inputMode = "url";
    input.placeholder = "https://";
    input.maxLength = 2048;
  } else input.maxLength = 60;
  row.append(title, input);
  return row;
}

export function messageComposer(
  container: Element,
  request: Request,
  initial: MessageBody = { text: "" },
) {
  const editor = messageEditor(container, initial);
  const root = container.querySelector<HTMLElement>("[data-composer]")!;
  const files = root.querySelector<HTMLElement>("[data-files]")!;
  const upload = root.querySelector<HTMLInputElement>("[data-upload]")!;
  const status = root.querySelector<HTMLElement>("[data-upload-status]")!;
  const buttons = root.querySelector<HTMLElement>("[data-buttons]")!;
  const proof = root.querySelector<HTMLElement>("[data-proof-buttons]")!;
  const add = root.querySelector<HTMLButtonElement>("[data-new-button]")!;
  let media: MessageAsset[] = [];
  let generation = 0;
  function change() {
    root.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function controls(
    item: HTMLElement,
    items: HTMLElement,
    draw: () => void,
    remove: () => void,
  ) {
    const actions = document.createElement("div");
    actions.className = "adm-actions";
    if (item.previousElementSibling)
      actions.append(
        action("Выше", () => {
          items.insertBefore(item, item.previousElementSibling);
          draw();
          change();
        }),
      );
    if (item.nextElementSibling)
      actions.append(
        action("Ниже", () => {
          items.insertBefore(item.nextElementSibling!, item);
          draw();
          change();
        }),
      );
    actions.append(
      action("Удалить", () => {
        remove();
        draw();
        change();
      }),
    );
    item.append(actions);
  }
  function drawFiles() {
    files.replaceChildren();
    for (const asset of media) {
      const row = document.createElement("div");
      row.className = "adm-stack";
      row.dataset.asset = asset.id;
      showAttachment(row, asset);
      files.append(row);
    }
    for (const row of files.querySelectorAll<HTMLElement>("[data-asset]")) {
      controls(
        row,
        files,
        () => {
          media = Array.from(files.children, (el) =>
            media.find((a) => a.id === el.getAttribute("data-asset"))!,
          );
          status.textContent = "";
          drawFiles();
        },
        () => row.remove(),
      );
    }
  }
  function readButtons() {
    return Array.from(buttons.children, (row) => ({
      label: row.querySelector<HTMLInputElement>("[data-label]")!.value.trim(),
      url: row.querySelector<HTMLInputElement>("[data-link]")!.value.trim(),
    }));
  }
  function preview() {
    proof.replaceChildren();
    for (const { label, url } of readButtons()) {
      if (!label || !telegramLink(url)) continue;
      const link = document.createElement("a");
      link.className = "btn sec sm";
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = label;
      proof.append(link);
    }
  }
  function drawButtons() {
    add.disabled = buttons.children.length >= 8;
    for (const row of buttons.querySelectorAll<HTMLElement>("[data-button]")) {
      row.querySelector(".adm-actions")?.remove();
      controls(row, buttons, drawButtons, () => row.remove());
    }
    preview();
  }
  function appendButton(label = "", url = "") {
    const row = document.createElement("div");
    row.className = "adm-set";
    row.dataset.button = "";
    row.append(
      edit("Текст кнопки", "label", label),
      edit("Ссылка HTTPS", "link", url),
    );
    buttons.append(row);
    drawButtons();
    return row;
  }
  buttons.addEventListener("input", preview);
  add.onclick = () => {
    appendButton().querySelector("input")!.focus();
    change();
  };
  async function attach(list: File[], version: number) {
    for (const file of list) {
      if (version !== generation) return;
      if (
        media.length >= 10 ||
        media.reduce((sum, a) => sum + a.bytes, file.size) > 25 * 1024 * 1024
      )
        throw new Error(
          "Для одного сообщения выбери до 10 файлов общим размером до 25 МБ.",
        );
      if (
        !file.size ||
        file.size > mediaBytes ||
        !mediaName.safeParse(file.name).success
      )
        throw new Error("Проверь имя и размер файла. Допустимо до 10 МБ.");
      const kind =
        file.type === "video/mp4"
          ? "video"
          : ["image/png", "image/jpeg"].includes(file.type)
            ? "photo"
            : "document";
      if (
        media.length &&
        (media[0]!.kind === "document") !== (kind === "document")
      )
        throw new Error("Вложи документы отдельно от фото и видео.");
      status.textContent = "Загружаю " + file.name + "…";
      const reply = await request({
        action: "uploadMedia",
        name: file.name,
        kind,
        data: await data(file),
      });
      if (version !== generation) return;
      const asset = messageAsset.parse(reply.asset);
      if (media.some((a) => a.id === asset.id))
        throw new Error("Этот файл уже прикреплён.");
      media.push(asset);
      drawFiles();
      change();
      status.textContent = "Файл прикреплён.";
    }
  }
  upload.onchange = () => {
    if (!upload.files?.length) return;
    const version = generation,
      list = Array.from(upload.files);
    upload.disabled = true;
    change();
    void attach(list, version)
      .catch((err: unknown) => {
        if (version === generation)
          status.textContent =
            err instanceof Error ? err.message : "Файл не загружен.";
      })
      .finally(() => {
        if (version === generation) {
          upload.disabled = false;
          upload.value = "";
        }
      });
  };
  function reset(value: MessageBody) {
    generation++;
    upload.value = "";
    upload.disabled = false;
    status.textContent = "";
    editor.reset(value);
    media = [...(value.media ?? [])];
    drawFiles();
    buttons.replaceChildren();
    for (const b of value.buttons ?? []) appendButton(b.label, b.url);
    drawButtons();
  }
  function read() {
    if (upload.disabled) throw new Error("Дождись загрузки файлов.");
    const links = readButtons();
    if (links.some((b) => !b.label || !telegramLink(b.url)))
      throw new Error("Проверь подпись и адрес HTTPS у каждой кнопки.");
    if (media.length > 1 && links.length)
      throw new Error(
        "Telegram не добавляет кнопки к альбому. Оставь одно вложение или убери кнопки.",
      );
    const parsed = messageBody.safeParse({
      ...editor.read(),
      ...(media.length ? { media } : {}),
      ...(links.length ? { buttons: links } : {}),
    });
    if (!parsed.success)
      throw new Error(
        media.length
          ? "Сократи подпись к вложению до 1024 знаков и проверь форматы файлов."
          : "Проверь текст и кнопки сообщения.",
      );
    return parsed.data;
  }
  reset(initial);
  return { reset, read };
}
