import {
  formatTelegram,
  telegramLink,
  type TelegramStyle,
  funnelCatalog,
  funnelBranch,
  funnelCommand,
  funnelPath,
  funnelPreview,
  funnelSaved,
  type FunnelCommand,
  type FunnelDraft,
} from "../../packages/contracts/funnels.js";

function required<T extends Element>(
  selector: string,
  scope: ParentNode = document,
) {
  const node = scope.querySelector<T>(selector);
  if (!node) throw new Error("Missing funnel control");
  return node;
}

const editor = required<HTMLFormElement>("#draft");
const draftSelect = required<HTMLSelectElement>("#drafts");
const steps = required("#steps");
const notice = required("#notice");
const entry = required<HTMLFormElement>("#entry");
const versionSelect = required<HTMLSelectElement>("[name=versionId]", entry);
const broadcast = required<HTMLFormElement>("#broadcast");
const tracker = required<HTMLFormElement>("#operation");
const operationId = required<HTMLInputElement>("[name=operationId]", tracker);
const draftResult = required("#draft-result");
let currentRevision = 0;
let currentSlug = "";
let busy = false;
const attempts = new Map<string, string>();
const errors: Record<string, string> = {
  stale_draft:
    "Черновик изменился. Открой сохранённую редакцию и повтори правку.",
  publication_required: "Проверь, что все выбранные материалы опубликованы.",
  invalid_graph:
    "Проверь первый шаг, переходы и ветви. Все шаги должны быть достижимы, без циклов.",
  source_conflict: "Эта метка уже ведёт к другой версии.",
  version_stopped: "Эта версия остановлена.",
  owner_telegram_required:
    "Сначала подтверди привязку своего Telegram в кабинете.",
  operation_not_found: "Операция с таким кодом не найдена.",
  invalid_request: "Проверь значения полей.",
  author_required: "Доступ автора закрыт.",
  sign_in_required: "Сеанс закончился. Войди в кабинет.",
};

async function request(command: FunnelCommand) {
  if (!funnelCommand.safeParse(command).success)
    throw new Error(errors.invalid_request);
  const response = await fetch(funnelPath, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  });
  const data = (await response.json()) as Record<string, unknown>;
  if (!response.ok)
    throw new Error(
      (typeof data.error === "string" && errors[data.error]) ||
        "Команда недоступна. Повтори позже.",
    );
  return data;
}

function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  notice.textContent = "";
  void action()
    .catch((error: unknown) => {
      notice.textContent =
        error instanceof Error ? error.message : "Цепочки временно недоступны.";
    })
    .finally(() => {
      busy = false;
    });
}

function input(form: HTMLFormElement, name: string) {
  return required<HTMLInputElement | HTMLTextAreaElement>(
    '[name="' + name + '"]',
    form,
  );
}

function option(label: string, value: string) {
  return new Option(label, value);
}

async function refresh() {
  const catalog = funnelCatalog.parse(await request({ action: "list" }));
  const publications = required<HTMLSelectElement>("[name=publicationId]");
  const selected = publications.value;
  publications.replaceChildren(
    option("Текстовый файл", ""),
    ...catalog.publications.map((p) => option(p.title, p.id)),
  );
  publications.value = selected;
  draftSelect.replaceChildren(
    option("Новая цепочка", ""),
    ...catalog.drafts.map((draft) => option(draft.title, draft.slug)),
  );
  draftSelect.value = currentSlug;

  const versions = required("#versions");
  const selection = versionSelect.value;
  versions.replaceChildren();
  versionSelect.replaceChildren(option("Выбери версию", ""));
  for (const version of catalog.versions) {
    const label = version.slug + " · редакция " + version.revision;
    const row = document.createElement("li");
    row.className = "row";
    const name = document.createElement("span");
    name.className = "rt rtt";
    name.textContent =
      label + (version.stopped ? " · остановлена" : " · действует");
    row.append(name);
    if (!version.stopped) {
      versionSelect.add(option(label, version.versionId));
      const stop = document.createElement("button");
      stop.type = "button";
      stop.className = "btn sm line";
      stop.textContent = "Остановить";
      stop.setAttribute("aria-label", "Остановить " + label);
      stop.onclick = () =>
        run(async () => {
          if (!window.confirm("Остановить оставшиеся отправки этой версии?"))
            return;
          await request({ action: "stop", versionId: version.versionId });
          await refresh();
        });
      row.append(stop);
    }
    versions.append(row);
  }
  if (
    Array.from(versionSelect.options).some(({ value }) => value === selection)
  )
    versionSelect.value = selection;

  required("#sources").replaceChildren(
    ...catalog.sources.map(({ source, versionId }) => {
      const row = document.createElement("li");
      row.className = "row";
      const version = catalog.versions.find(
        (record) => record.versionId === versionId,
      );
      row.textContent =
        source +
        (version
          ? " · " + version.slug + " · редакция " + version.revision
          : "");
      return row;
    }),
  );
}

function addChoice(
  container: Element,
  choice?: { label: string; next: string },
) {
  if (container.children.length >= 5) return;
  const template = required<HTMLTemplateElement>("#choice");
  const row = required<HTMLFieldSetElement>(
    "fieldset",
    template.content.cloneNode(true) as DocumentFragment,
  );
  if (choice) {
    required<HTMLInputElement>('[data-choice="label"]', row).value =
      choice.label;
    required<HTMLInputElement>('[data-choice="next"]', row).value = choice.next;
  }
  required<HTMLButtonElement>("[data-remove-choice]", row).onclick = () =>
    row.remove();
  container.append(row);
}

function addStep(step?: FunnelDraft["steps"][number]) {
  const template = required<HTMLTemplateElement>("#step");
  const fieldset = required<HTMLFieldSetElement>(
    "fieldset",
    template.content.cloneNode(true) as DocumentFragment,
  );
  const choices = required("[data-choices]", fieldset);
  if (step) {
    const values = { ...step, delaySeconds: String(step.delaySeconds) };
    for (const name of [
      "id",
      "text",
      "delaySeconds",
      "next",
      "offerId",
    ] as const) {
      required<HTMLInputElement | HTMLTextAreaElement>(
        '[data-field="' + name + '"]',
        fieldset,
      ).value = values[name] ?? "";
    }
    if (step.branch) {
      required<HTMLDetailsElement>("details", fieldset).open = true;
      for (const field of ["kind", "target", "yes", "no"] as const) {
        required<HTMLInputElement | HTMLSelectElement>(
          '[data-field="' + field + '"]',
          fieldset,
        ).value = step.branch[field];
      }
    }
    for (const choice of step.choices ?? []) addChoice(choices, choice);
  }
  required<HTMLButtonElement>("[data-add-choice]", fieldset).onclick = () =>
    addChoice(choices);
  required<HTMLButtonElement>("[data-remove]", fieldset).onclick = () =>
    fieldset.remove();
  setupFormatting(fieldset, Boolean(step?.format));
  steps.append(fieldset);
}

function resetEditor(slug = "", revision = 0, draft?: FunnelDraft) {
  editor.reset();
  currentSlug = slug;
  currentRevision = revision;
  input(editor, "slug").value = slug;
  input(editor, "slug").readOnly = Boolean(slug);
  steps.replaceChildren();
  if (draft) {
    input(editor, "title").value = draft.title;
    input(editor, "first").value = draft.first;
    if ("publicationId" in draft.material) {
      input(editor, "publicationId").value = draft.material.publicationId;
      input(editor, "following").value =
        draft.material.following?.join(", ") ?? "";
      input(editor, "days").value = draft.material.days?.toString() ?? "";
      required<HTMLInputElement>("[name=renewable]", editor).checked = Boolean(
        draft.material.renewable,
      );
    } else {
      input(editor, "materialTitle").value = draft.material.title;
      input(editor, "materialContent").value = draft.material.content;
    }
    for (const step of draft.steps) addStep(step);
  } else {
    addStep();
  }
}

function editDraft(): FunnelDraft {
  const following = input(editor, "following")
    .value.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (following.length && !input(editor, "publicationId").value)
    throw new Error("Выбери первый материал мини-курса.");
  return {
    title: input(editor, "title").value,
    material: input(editor, "publicationId").value
      ? {
          publicationId: input(editor, "publicationId").value.trim(),
          ...(following.length ? { following } : {}),
          ...(input(editor, "days").value
            ? { days: Number(input(editor, "days").value) }
            : {}),
          renewable: required<HTMLInputElement>("[name=renewable]", editor)
            .checked,
        }
      : {
          title: input(editor, "materialTitle").value,
          content: input(editor, "materialContent").value,
        },
    first: input(editor, "first").value.trim(),
    steps: Array.from(steps.children, (fieldset) => {
      const value = (field: string) =>
        required<HTMLInputElement | HTMLTextAreaElement>(
          '[data-field="' + field + '"]',
          fieldset,
        ).value.trim();
      const branch = value("kind")
        ? funnelBranch.safeParse({
            kind: value("kind"),
            target: value("target"),
            yes: value("yes"),
            no: value("no"),
          })
        : null;
      if (branch && !branch.success)
        throw new Error(
          "Проверь условие и коды переходов в шаге " + value("id"),
        );
      const next = value("next");
      const offerId = value("offerId");
      const choices = Array.from(
        required("[data-choices]", fieldset).children,
        (row) => ({
          label: required<HTMLInputElement>('[data-choice="label"]', row).value,
          next: required<HTMLInputElement>(
            '[data-choice="next"]',
            row,
          ).value.trim(),
        }),
      );
      return {
        id: value("id"),
        text: value("text"),
        ...(required<HTMLInputElement>("[data-rich]", fieldset).checked
          ? { format: "rich" as const }
          : {}),
        delaySeconds: Number(value("delaySeconds")),
        ...(next ? { next } : {}),
        ...(branch ? { branch: branch.data } : {}),
        ...(offerId ? { offerId } : {}),
        ...(choices.length ? { choices } : {}),
      };
    }),
  };
}

async function runOperation(
  body:
    | Omit<Extract<FunnelCommand, { action: "test" }>, "operationId">
    | Omit<Extract<FunnelCommand, { action: "broadcast" }>, "operationId">,
) {
  const key = JSON.stringify(body);
  const id = attempts.get(key) ?? crypto.randomUUID();
  attempts.set(key, id);
  await request({ ...body, operationId: id });
  attempts.delete(key);
  operationId.value = id;
}

function readinessMessage(view: { reason?: string | undefined }) {
  return (view.reason && errors[view.reason]) || "Проверь черновик.";
}

function saved() {
  if (!currentSlug) throw new Error("Сначала сохрани черновик.");
  return { slug: currentSlug, expectedRevision: currentRevision };
}

draftSelect.onchange = () => {
  const slug = draftSelect.value;
  run(async () => {
    draftResult.textContent = "";
    if (!slug) resetEditor();
    else {
      const view = funnelPreview.parse(
        await request({ action: "preview", slug }),
      );
      resetEditor(slug, view.revision, view.draft);
    }
  });
};
required<HTMLButtonElement>("#add-step").onclick = () => {
  if (steps.children.length < 30) addStep();
};
editor.onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const slug = input(editor, "slug").value;
    const result = funnelSaved.parse(
      await request({
        action: "save",
        slug,
        expectedRevision: currentRevision,
        draft: editDraft(),
      }),
    );
    currentSlug = slug;
    currentRevision = result.revision;
    input(editor, "slug").readOnly = true;
    draftResult.textContent = result.valid
      ? "Черновик сохранён."
      : "Черновик сохранён. " + readinessMessage(result);
    await refresh();
  });
};
required<HTMLButtonElement>("#preview").onclick = () =>
  run(async () => {
    const { slug } = saved();
    const view = funnelPreview.parse(
      await request({ action: "preview", slug }),
    );
    draftResult.textContent = view.valid
      ? "Редакция " + view.revision + " готова к публикации."
      : readinessMessage(view);
  });
required<HTMLButtonElement>("#publish").onclick = () =>
  run(async () => {
    const version = saved();
    if (
      !window.confirm(
        "Опубликовать сохранённую редакцию " + version.expectedRevision + "?",
      )
    )
      return;
    const view = await request({ action: "publish", ...version });
    draftResult.textContent =
      "Редакция опубликована. Теперь создай ссылку для источника.";
    await refresh();
    if (typeof view.versionId === "string")
      versionSelect.value = view.versionId;
  });
required<HTMLButtonElement>("#test-run").onclick = () =>
  run(async () => {
    await runOperation({ action: "test", ...saved() });
    draftResult.textContent =
      "Открой свой Telegram. Ожидание между шагами пропущено.";
  });
entry.onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const view = await request({
      action: "entry",
      versionId: versionSelect.value,
      source: input(entry, "source").value,
    });
    if (
      typeof view.botUrl !== "string" ||
      !/^https:\/\/(?:t\.me|telegram\.invalid)\//.test(view.botUrl)
    )
      throw new Error("Бот временно недоступен.");
    const link = document.createElement("a");
    link.className = "link";
    link.href = view.botUrl;
    link.textContent = view.botUrl;
    required("#entry-result").replaceChildren(link);
    await refresh();
  });
};
const allSubscribers = required<HTMLInputElement>("[name=all]", broadcast);
allSubscribers.onchange = () => {
  input(broadcast, "recipients").disabled = allSubscribers.checked;
};
broadcast.onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const recipients = allSubscribers.checked
      ? "all"
      : input(broadcast, "recipients")
          .value.split(",")
          .map((part) => part.trim())
          .filter(Boolean);
    const text = input(broadcast, "text").value;
    const offerId = input(broadcast, "offerId").value.trim();
    if (
      !window.confirm(
        recipients === "all"
          ? "Отправить сообщение всем подписчикам бота?"
          : "Запустить отправку указанным контактам?",
      )
    )
      return;
    await runOperation({
      action: "broadcast",
      recipients,
      text,
      ...(offerId ? { offerId } : {}),
    });
    broadcast.reset();
    input(broadcast, "recipients").disabled = false;
    required("#broadcast-result").textContent =
      "Рассылка поставлена в очередь.";
  });
};
tracker.onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const view = await request({
      action: "status",
      operationId: operationId.value,
    });
    const labels: Record<string, string> = {
      pending: "Ожидают",
      sending: "Отправляются",
      delivered: "Приняты Telegram",
      rejected: "Отклонены Telegram",
      suppressed: "Отменены",
      unknown: "Результат неизвестен",
    };
    const deliveries = view.deliveries;
    const result =
      typeof deliveries === "object" && deliveries
        ? Object.entries(deliveries)
            .map(
              ([state, count]) =>
                (labels[state] ?? state) + " · " + String(count),
            )
            .join("\n")
        : "";
    required("#operation-result").textContent =
      result || "У операции нет отправок.";
  });
};

resetEditor();
run(refresh);

function setupFormatting(fieldset: Element, enabled: boolean) {
  const toggle = required<HTMLInputElement>("[data-rich]", fieldset);
  const area = required<HTMLTextAreaElement>('[data-field="text"]', fieldset);
  const tools = required<HTMLElement>("[data-style-tools]", fieldset);
  const toolbar = required("[data-toolbar]", fieldset);
  const proof = required<HTMLElement>("[data-proof]", fieldset);
  toggle.checked = enabled;
  function appendLines(node: Element, value: string) {
    value.split("\n").forEach((line, i) => {
      if (i) node.append(document.createElement("br"));
      node.append(line);
    });
  }
  function refreshProof() {
    tools.hidden = !toggle.checked;
    area.setCustomValidity("");
    proof.replaceChildren();
    if (!toggle.checked || !area.value.trim()) return;
    const message = formatTelegram(area.value.trim());
    if (!message) {
      const warning = "Проверь парные теги, адрес ссылки и выделение текста.";
      proof.textContent = warning;
      area.setCustomValidity(warning);
      return;
    }
    let cursor = 0;
    const tags = {
      bold: "strong",
      italic: "em",
      strikethrough: "s",
      underline: "u",
      text_link: "a",
      blockquote: "blockquote",
      code: "code",
      pre: "pre",
      spoiler: "mark",
    };
    for (const item of message.entities) {
      appendLines(proof, message.text.slice(cursor, item.offset));
      const part = document.createElement(tags[item.type]);
      if (item.url && part instanceof HTMLAnchorElement) {
        part.href = item.url;
        part.target = "_blank";
        part.rel = "noopener noreferrer";
      }
      cursor = item.offset + item.length;
      appendLines(part, message.text.slice(item.offset, cursor));
      proof.append(part);
    }
    appendLines(proof, message.text.slice(cursor));
  }
  for (const [tag, label] of Object.entries({
    b: "Жирный",
    i: "Курсив",
    u: "Подчеркнуть",
    s: "Зачеркнуть",
    code: "Код",
    pre: "Блок кода",
    blockquote: "Цитата",
    spoiler: "Спойлер",
    a: "Ссылка",
  } satisfies Record<TelegramStyle, string>)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn sm";
    button.textContent = label;
    button.onclick = () => {
      const start = area.selectionStart,
        end = area.selectionEnd;
      const content = area.value.slice(start, end);
      if (!content.trim() || content.includes("<")) {
        notice.textContent = "Выдели фрагмент без других тегов.";
        area.focus();
        return;
      }
      const url = tag === "a" ? window.prompt("Адрес ссылки HTTPS") : null;
      if (tag === "a" && !url) return;
      if (url && !telegramLink(url)) {
        notice.textContent = "Проверь адрес ссылки.";
        area.focus();
        return;
      }
      const replacement =
        "<" +
        tag +
        (url ? ' href="' + url.replaceAll("&", "&amp;") + '"' : "") +
        ">" +
        content +
        "</" +
        tag +
        ">";
      const next =
        area.value.slice(0, start) + replacement + area.value.slice(end);
      const before = formatTelegram(area.value);
      const after = formatTelegram(next);
      if (
        !before ||
        !after ||
        before.text !== after.text ||
        next.length > area.maxLength
      ) {
        notice.textContent =
          "Проверь границы выделения, длину текста и адрес ссылки.";
        return;
      }
      area.setRangeText(replacement, start, end, "end");
      area.focus();
      notice.textContent = "";
      area.dispatchEvent(new Event("input", { bubbles: true }));
    };
    toolbar.append(button);
  }
  area.addEventListener("input", refreshProof);
  toggle.onchange = refreshProof;
  refreshProof();
}
