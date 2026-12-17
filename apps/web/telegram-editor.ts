import {
  compose,
  mark,
  splitMessage,
  type MessageText,
  type TextRun,
} from "../../packages/contracts/telegram-composer.js";
import {
  telegramLink,
  type TelegramStyle,
} from "../../packages/contracts/telegram-format.js";

const tags = {
  b: "strong",
  i: "em",
  u: "u",
  s: "s",
  code: "code",
  pre: "pre",
  blockquote: "blockquote",
  spoiler: "mark",
  a: "a",
} as const;
const tools: [TelegramStyle | null, string][] = [
  ["b", "Жирный"],
  ["i", "Курсив"],
  ["u", "Подчеркнуть"],
  ["s", "Зачеркнуть"],
  ["code", "Код"],
  ["pre", "Блок кода"],
  ["blockquote", "Цитата"],
  ["spoiler", "Спойлер"],
  ["a", "Ссылка"],
  [null, "Без стиля"],
];
const attributes = new WeakMap<Node, Omit<TextRun, "text">>();
export function paint(root: HTMLElement, parts: TextRun[], editable = false) {
  root.replaceChildren();
  for (const part of parts) {
    if (!part.style) {
      root.append(part.text);
      continue;
    }
    const node = document.createElement(tags[part.style]);
    if (part.url && node instanceof HTMLAnchorElement) {
      if (editable) node.title = part.url;
      else {
        node.href = part.url;
        node.target = "_blank";
        node.rel = "noopener noreferrer";
      }
    }
    node.textContent = part.text;
    attributes.set(node, {
      style: part.style,
      ...(part.url ? { url: part.url } : {}),
    });
    root.append(node);
  }
}
function parts(root: HTMLElement): TextRun[] {
  // Only our own elements carry style. Pasted content is plain text.
  const result: TextRun[] = [];
  function visit(node: Node, style: Omit<TextRun, "text"> = {}) {
    if (node.nodeType === Node.TEXT_NODE)
      result.push({ ...style, text: node.textContent ?? "" });
    else if (node instanceof HTMLBRElement) {
      if (node.nextSibling) result.push({ text: "\n" });
    } else
      for (const child of node.childNodes)
        visit(child, attributes.get(child) ?? style);
  }
  visit(root);
  return result;
}
function selectText(root: HTMLElement, start: number, end: number) {
  root.focus();
  const cursor = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = new Range();
  let at = 0,
    positioned = false;
  for (let node = cursor.nextNode(); node; node = cursor.nextNode()) {
    const last = at + (node.textContent ?? "").length;
    if (!positioned && last >= start) {
      range.setStart(node, start - at);
      positioned = true;
    }
    if (last >= end) {
      range.setEnd(node, end - at);
      const selection = getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return;
    }
    at = last;
  }
}

export function messageEditor(
  container: Element,
  initial: MessageText = { text: "" },
) {
  const root = container.querySelector<HTMLElement>("[data-composer]")!;
  const area = root.querySelector<HTMLElement>("[data-field=text]")!;
  const toolbar = root.querySelector<HTMLElement>("[data-toolbar]")!;
  const proof = root.querySelector<HTMLElement>("[data-proof]")!;
  const error = root.querySelector<HTMLElement>("[data-composer-error]")!;
  const links = root.querySelector<HTMLElement>("[data-link-form]")!;
  const address = root.querySelector<HTMLInputElement>("[data-address]")!;
  let selection: { start: number; end: number } | undefined;
  let dirty = false;
  let original = initial;
  const warn = (text: string) => {
    error.textContent = text;
    area.setAttribute("aria-invalid", String(!!text));
  };
  const read = () => {
    const current = dirty ? compose(parts(area)) : original;
    if (!current?.text.trim()) {
      warn(
        "Напиши сообщение. С оформлением оно может содержать до 3500 знаков и 100 выделений.",
      );
      area.focus();
      throw new Error(error.textContent);
    }
    return current;
  };
  function reset(value: MessageText) {
    original = {
      text: value.text,
      ...(value.format ? { format: value.format } : {}),
    };
    dirty = false;
    selection = undefined;
    links.hidden = true;
    address.value = "";
    const runs = splitMessage(value);
    paint(area, runs, true);
    paint(proof, runs);
    warn("");
  }
  let replaceWhole = false;
  function refresh() {
    if (replaceWhole) {
      // Replacing the complete message must not inherit an old link or block style.
      replaceWhole = false;
      const text = parts(area)
        .map((part) => part.text)
        .join("");
      area.textContent = text;
      if (text) selectText(area, text.length, text.length);
    }
    dirty = true;
    selection = undefined;
    links.hidden = true;
    address.value = "";
    const runs = parts(area);
    const message = compose(runs);
    paint(proof, message ? splitMessage(message) : []);
    warn(
      !message && area.textContent?.trim()
        ? "Сократи сообщение или убери часть оформления."
        : "",
    );
  }
  function remember() {
    const selected = getSelection();
    if (!selected?.rangeCount) return;
    const range = selected.getRangeAt(0);
    if (!area.contains(range.commonAncestorContainer)) return;
    const prefix = new Range();
    prefix.selectNodeContents(area);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    selection = range.collapsed
      ? undefined
      : { start, end: start + range.toString().length };
  }
  function apply(style: TelegramStyle | null, url?: string) {
    const current = selection;
    if (!current) {
      warn("Сначала выдели фрагмент сообщения.");
      area.focus();
      return;
    }
    if (style === "a" && !url) {
      links.hidden = false;
      address.focus();
      return;
    }
    const runs = mark(parts(area), current.start, current.end, style, url);
    if (!runs) {
      warn("Проверь выделение и длину сообщения.");
      return;
    }
    const next = compose(runs)!;
    paint(area, splitMessage(next), true);
    area.dispatchEvent(new Event("input", { bubbles: true }));
    selectText(area, current.start, current.end);
    selection = current;
  }
  toolbar.replaceChildren();
  for (const [style, label] of tools) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn sm";
    button.dataset.style = style ?? "clear";
    button.textContent = label;
    button.onpointerdown = (event) => {
      remember();
      event.preventDefault();
    };
    button.onclick = () => apply(style);
    toolbar.append(button);
  }
  function link() {
    if (!telegramLink(address.value)) {
      warn("Проверь адрес ссылки. Нужен безопасный адрес HTTPS.");
      address.focus();
      return;
    }
    apply("a", address.value);
  }
  function cancel() {
    links.hidden = true;
    address.value = "";
    warn("");
    if (selection) selectText(area, selection.start, selection.end);
  }
  root.querySelector<HTMLButtonElement>("[data-link-apply]")!.onclick = link;
  root.querySelector<HTMLButtonElement>("[data-link-cancel]")!.onclick = cancel;
  address.onkeydown = (event) => {
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      if (event.key === "Enter") link();
      else cancel();
    }
  };
  area.addEventListener("input", refresh);
  area.addEventListener("keyup", remember);
  area.addEventListener("pointerup", remember);
  area.addEventListener("blur", remember);
  area.addEventListener("keydown", (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    const key = event.key.toLowerCase();
    if (key === "b" || key === "u" || key === "i") {
      event.preventDefault();
      remember();
      apply(key);
    }
  });
  // Keep line breaks as text nodes so offsets also work across paragraphs.
  area.addEventListener("beforeinput", (event) => {
    const selection = getSelection();
    replaceWhole = Boolean(
      selection &&
      !selection.isCollapsed &&
      selection.rangeCount &&
      area.contains(selection.getRangeAt(0).commonAncestorContainer) &&
      !event.isComposing &&
      ["insertText", "insertReplacementText", "insertFromPaste"].includes(
        event.inputType,
      ) &&
      selection.getRangeAt(0).toString() === area.textContent,
    );
    if (
      event.inputType !== "insertParagraph" &&
      event.inputType !== "insertLineBreak"
    )
      return;
    event.preventDefault();
    const selected = getSelection();
    if (!selected?.rangeCount) return;
    const range = selected.getRangeAt(0);
    if (!area.contains(range.commonAncestorContainer)) return;
    range.deleteContents();
    const br = document.createTextNode("\n");
    range.insertNode(br);
    selected.collapse(br, 1);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  reset(initial);
  return { reset, read };
}
