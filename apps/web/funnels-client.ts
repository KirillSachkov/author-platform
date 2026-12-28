import { z } from "zod";
import { messageComposer } from "./message-composer.js";
import { messagesClient } from "./messages-client.js";
import {
  funnelDraft,
  funnelCatalog,
  funnelBranch,
  funnelCommand,
  funnelPath,
  funnelPreview,
  funnelSaved,
  parseFunnelReply,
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
const messages = new WeakMap<Element, ReturnType<typeof messageComposer>>();
let baseline = "";
const notice = required("#notice");
const entry = required<HTMLFormElement>("#entry");
const versionSelect = required<HTMLSelectElement>("[name=versionId]", entry);
const draftHistory = required<HTMLSelectElement>("#draft-history");
const tracker = required<HTMLFormElement>("#operation");
const operationId = required<HTMLInputElement>("[name=operationId]", tracker);
const draftResult = required("#draft-result");
let currentRevision = 0;
let openedRevision = 0;
let currentSlug = "";
let busy = false;
const attempts = new Map<string, string>();
const errors: Record<string, string> = {
  stale_draft:
    "Черновик изменился. Открой сохранённую редакцию и повтори правку.",
  protected_video:
    "Закрытое видео требует подтверждённого входа. Для выдачи выбери материал без закрытой записи.",
  publication_required: "Проверь, что все выбранные материалы опубликованы.",
  invalid_graph:
    "Проверь первый шаг, переходы и ветви. Все шаги должны быть достижимы, без циклов.",
  source_conflict: "Эта метка уже ведёт к другой версии.",
  version_stopped: "Эта версия остановлена.",
  owner_telegram_required:
    "Сначала подтверди привязку своего Telegram в кабинете.",
  operation_not_found: "Операция с таким кодом не найдена.",
  invalid_media:
    "Проверь тип и размер файла. Для выдачи одним сообщением нужен MP4 с одной дорожкой H.264 без звука.",
  stale_approval:
    "Сообщение или получатели изменились. Проверь отправку заново.",
  schedule_elapsed:
    "Указанное время прошло. Выбери другое и сохрани сообщение.",
  empty_audience: "Среди выбранных контактов нет доступных подписчиков.",
  channel_unavailable: "Этот канал не подключён к боту.",
  already_confirmed:
    "Редакция уже подтверждена. Открой сохранённое сообщение и проверь статус.",
  message_cancelled: "Редакция отменена. Сохрани новую версию.",
  invalid_request: "Проверь значения полей.",
  author_required: "Доступ автора закрыт.",
  sign_in_required: "Сеанс закончился. Войди в кабинет.",
};

async function request(command: FunnelCommand) {
  const input = funnelCommand.safeParse(command);
  if (!input.success) throw new Error(errors.invalid_request);
  command = input.data;
  const response = await fetch(funnelPath, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(command),
  }).catch(() => {
    throw new Error(
      "Нет ответа от сервера. Сверь сохранённую редакцию перед повтором.",
    );
  });
  const view: unknown = await response.json();
  const { view: data } = parseFunnelReply(command, {
    status: response.status,
    view,
  });
  if (response.status !== 200)
    throw new Error(
      (typeof data.error === "string" && errors[data.error]) ||
        "Команда недоступна. Повтори позже.",
    );
  return data;
}

function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  draftSelect.disabled = true;
  draftHistory.disabled = true;
  notice.textContent = "";
  void action()
    .catch((error: unknown) => {
      notice.textContent =
        error instanceof Error ? error.message : "Цепочки временно недоступны.";
    })
    .finally(() => {
      draftSelect.value = currentSlug;
      draftSelect.disabled = false;
      draftHistory.value = openedRevision ? String(openedRevision) : "";
      draftHistory.disabled = draftHistory.options.length < 2;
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
  required("#issued-options").replaceChildren(
    ...catalog.publications.map((p) => option(p.title, p.id)),
  );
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
    ...catalog.sources.map(({ source, versionId, ...stats }) => {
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
      if (stats.starts !== undefined)
        row.append(
          ` · Уникальные старты ${stats.starts} (новые ${stats.fresh}, вернулись ${stats.returning}) · Telegram принял ${stats.delivered} · Открыто ссылок ${stats.opened} · Подписались ${stats.subscriptions} · Отказались ${stats.stops}`,
        );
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
    for (const name of ["id", "delaySeconds", "next", "offerId"] as const) {
      required<HTMLInputElement | HTMLTextAreaElement>(
        '[data-field="' + name + '"]',
        fieldset,
      ).value = values[name] ?? "";
    }
    required<HTMLInputElement>('[data-field="waitlist"]', fieldset).value =
      step.waitlist?.label ?? "";
    if (step.branch) {
      required<HTMLDetailsElement>("[data-branch]", fieldset).open = true;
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
  messages.set(fieldset, messageComposer(fieldset, request, step));
  steps.append(fieldset);
}

function draftSnapshot(input: FunnelDraft) {
  const draft = funnelDraft.parse(input);
  if ("publicationId" in draft.material) draft.material.renewable ??= false;
  return JSON.stringify(draft);
}

function resetEditor(slug = "", revision = 0, draft?: FunnelDraft) {
  editor.reset();
  currentSlug = slug;
  currentRevision = revision;
  openedRevision = revision;
  baseline = draft ? draftSnapshot(draft) : "";
  input(editor, "slug").value = slug;
  input(editor, "slug").readOnly = Boolean(slug);
  steps.replaceChildren();
  if (draft) {
    input(editor, "title").value = draft.title;
    input(editor, "first").value = draft.first;
    required<HTMLInputElement>("[name=singleMessage]", editor).checked =
      !!draft.singleMessage;
    if ("publicationId" in draft.material) {
      input(editor, "publicationId").value = draft.material.publicationId;
      input(editor, "following").value =
        draft.material.following?.join(", ") ?? "";
      input(editor, "days").value = draft.material.days?.toString() ?? "";
      required<HTMLInputElement>("[name=renewable]", editor).checked = Boolean(
        draft.material.renewable,
      );
    } else if ("app" in draft.material) {
      input(editor, "appLabel").value = draft.material.app.label;
      input(editor, "appUrl").value = draft.material.app.url;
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
  const app = input(editor, "appUrl").value.trim();
  const label = input(editor, "appLabel").value.trim();
  if (Boolean(app) !== Boolean(label))
    throw new Error("Для приложения нужны и кнопка, и адрес.");
  if (
    app &&
    ["publicationId", "materialTitle", "materialContent"].some((name) =>
      input(editor, name).value.trim(),
    )
  )
    throw new Error("Выбери что-то одно: материал, текст или приложение.");
  return {
    title: input(editor, "title").value,
    material: app
      ? { app: { label, url: app } }
      : input(editor, "publicationId").value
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
    ...(required<HTMLInputElement>("[name=singleMessage]", editor).checked
      ? { singleMessage: true as const }
      : {}),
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
      const waitlist = value("waitlist");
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
      const body = messages.get(fieldset)!.read();
      if (
        (body.media?.length ?? 0) > 1 &&
        (choices.length || offerId || waitlist)
      )
        throw new Error(
          "Убери ветви с кнопками, предложение и лист ожидания у шага с альбомом.",
        );
      return {
        id: value("id"),
        ...body,
        delaySeconds: Number(value("delaySeconds")),
        ...(next ? { next } : {}),
        ...(branch ? { branch: branch.data } : {}),
        ...(offerId ? { offerId } : {}),
        ...(waitlist ? { waitlist: { label: waitlist } } : {}),
        ...(choices.length ? { choices } : {}),
      };
    }),
  };
}

async function runOperation(
  body: Omit<Extract<FunnelCommand, { action: "test" }>, "operationId">,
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
  const current = funnelDraft.safeParse(editDraft());
  if (
    !currentSlug ||
    !current.success ||
    draftSnapshot(current.data) !== baseline
  )
    throw new Error("Сначала сохрани черновик.");
  return { slug: currentSlug, expectedRevision: currentRevision };
}

async function refreshHistory() {
  if (!currentSlug) {
    draftHistory.replaceChildren(option("Нет редакций", ""));
    return;
  }
  draftHistory.replaceChildren(
    option("Редакция " + currentRevision, String(currentRevision)),
  );
  const list = z
    .array(z.object({ revision: z.int(), title: z.string() }))
    .parse((await request({ action: "history", slug: currentSlug })).revisions);
  draftHistory.replaceChildren(
    ...list.map((r) =>
      option("Редакция " + r.revision + " · " + r.title, String(r.revision)),
    ),
  );
}
draftHistory.onchange = () =>
  run(async () => {
    const revision = Number(draftHistory.value);
    const view = funnelPreview.parse(
      await request({ action: "preview", slug: currentSlug, revision }),
    );
    resetEditor(currentSlug, currentRevision, view.draft);
    openedRevision = revision;
    if (revision !== currentRevision) {
      baseline = "";
      draftResult.textContent =
        "Открыта ранняя редакция. Сохрани её как новую, чтобы продолжить.";
    } else draftResult.textContent = "Открыта последняя сохранённая редакция.";
  });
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
    await refreshHistory();
  });
};
required<HTMLButtonElement>("#add-step").onclick = () => {
  if (steps.children.length < 30) addStep();
};
editor.onsubmit = (event) => {
  event.preventDefault();
  run(async () => {
    const slug = input(editor, "slug").value;
    const draft = editDraft();
    if ("app" in draft.material && !funnelDraft.safeParse(draft).success)
      throw new Error(
        "Для приложения нужны название кнопки, адрес HTTPS, выдача одним сообщением и один шаг без задержки с текстом до 900 знаков и без других действий. Можно прикрепить одно фото.",
      );
    if (draft.singleMessage && !funnelDraft.safeParse(draft).success)
      throw new Error(
        "Для выдачи одним сообщением нужны одна публикация и один шаг без задержки с MP4, подписью до 900 знаков и без других действий.",
      );
    const result = funnelSaved.parse(
      await request({
        action: "save",
        slug,
        expectedRevision: currentRevision,
        draft,
      }),
    );
    currentSlug = slug;
    currentRevision = result.revision;
    openedRevision = currentRevision;
    if (![...draftSelect.options].some((o) => o.value === slug))
      draftSelect.add(option(draft.title, slug));
    baseline = draftSnapshot(draft);
    input(editor, "slug").readOnly = true;
    draftResult.textContent = result.valid
      ? "Черновик сохранён."
      : "Черновик сохранён. " + readinessMessage(result);
    await refreshHistory();
    await refresh();
  });
};
required<HTMLButtonElement>("#preview").onclick = () =>
  run(async () => {
    const { slug, expectedRevision } = saved();
    draftResult.textContent = "";
    const view = funnelPreview.parse(
      await request({ action: "preview", slug }),
    );
    if (view.revision !== expectedRevision) throw new Error(errors.stale_draft);
    draftResult.textContent = view.valid
      ? "Редакция " + view.revision + " готова к публикации."
      : readinessMessage(view);
    if (view.valid && view.deliveryPreview) {
      const message = document.createElement("p");
      message.style.whiteSpace = "pre-line";
      message.textContent = view.deliveryPreview.join("\n\n");
      draftResult.append(message);
    }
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
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "btn";
    copy.textContent = "Скопировать ссылку";
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(link.href);
        copy.textContent = "Скопировано";
      } catch {
        window.getSelection()?.selectAllChildren(link);
      }
    };
    required("#entry-result").replaceChildren(link, copy);
    await refresh();
  });
};
messagesClient(request, operationId);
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
