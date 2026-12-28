import { z } from "zod";
import { type FunnelCommand } from "../../packages/contracts/funnels.js";
import {
  messageApproval,
  messageEdition as edition,
  messageList as list,
  messageDraft,
  type MessageDraft,
  type MessageApproval,
} from "../../packages/contracts/communications.js";
import { splitMessage } from "../../packages/contracts/telegram-composer.js";
import { paint } from "./telegram-editor.js";
import { messageComposer, showAttachment } from "./message-composer.js";

type Request = (command: FunnelCommand) => Promise<Record<string, unknown>>;
function when(value: string | null) {
  return value
    ? new Date(value).toLocaleString("ru-RU", {
        dateStyle: "medium",
        timeStyle: "long",
      })
    : "Сразу после подтверждения";
}
function local(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 19);
}
function reviewMessage(
  container: HTMLElement,
  summary: HTMLElement,
  approval: MessageApproval,
  draft: MessageDraft,
) {
  const target = draft.target;
  const choice =
    target.kind === "channel"
      ? "Канал " + approval.destination
      : (target.recipients === "all"
          ? "Подписчики · " + approval.eligible?.join(", ")
          : "Получат по Telegram ID · " + approval.eligible?.join(", ")) +
        "\nДоступных адресатов · " +
        approval.audience +
        (target.offerId ? "\nИсключить купивших · " + target.offerId : "");
  summary.textContent = [
    draft.title + " · редакция " + approval.revision,
    choice,
    when(approval.sendAt),
  ].join("\n");
  const text = document.createElement("div");
  text.dataset.proof = "";
  paint(text, splitMessage(draft.body));
  container.replaceChildren(text);
  for (const asset of draft.body.media ?? []) showAttachment(container, asset);
  for (const button of draft.body.buttons ?? []) {
    const caption = document.createElement("p");
    caption.className = "fine";
    caption.textContent = button.label + " · " + button.url;
    container.append(caption);
  }
}
export function messagesClient(request: Request, operation: HTMLInputElement) {
  const section = document.querySelector<HTMLElement>("#messages")!;
  const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) =>
    section.querySelector<T>(selector)!;
  const form = get<HTMLFormElement>("#broadcast");
  const posts = get<HTMLSelectElement>("#message-drafts");
  const revisions = get<HTMLSelectElement>("#message-history");
  const title = get<HTMLInputElement>("[name=postTitle]");
  const audience = get<HTMLSelectElement>("[name=target]");
  const recipients = get<HTMLTextAreaElement>("[name=recipients]");
  const tag = get<HTMLInputElement>("[name=releaseTag]"),
    issued = get<HTMLInputElement>("[name=issued]"),
    topic = get<HTMLInputElement>("[name=topic]"),
    exclude = get<HTMLInputElement>("[name=excludeClub]"),
    waitlist = get<HTMLInputElement>("[name=waitlist]");
  const offer = get<HTMLInputElement>("[name=offerId]");
  const clock = get<HTMLInputElement>("[name=sendAt]");
  const editor = messageComposer(form, request);
  const panel = get<HTMLElement>("#message-approval");
  const consent = get<HTMLInputElement>("#message-consent");
  const result = get<HTMLElement>("#broadcast-result");
  const submit = get("#message-confirm");
  const cancel = get("#message-cancel");
  let id: string = crypto.randomUUID();
  let revision = 0;
  let openedRevision = 0;
  let baseline = "";
  let originalTime: string | null = null;
  let busy = false;
  let plan: { approval: MessageApproval; operationId: string } | undefined;
  let trial: { key: string; operationId: string } | undefined;
  function invalidate() {
    panel.hidden = true;
    consent.checked = false;
    submit.disabled = true;
    plan = undefined;
  }
  function execute(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    section.setAttribute("aria-busy", "true");
    result.textContent = "";
    posts.disabled = true;
    revisions.disabled = true;
    void work()
      .catch((err: unknown) => {
        result.textContent =
          err instanceof Error && !(err instanceof z.ZodError)
            ? err.message
            : "Не удалось открыть сообщение. Проверь редакцию и повтори.";
      })
      .finally(() => {
        busy = false;
        section.removeAttribute("aria-busy");
        posts.disabled = false;
        revisions.disabled = revisions.options.length < 2;
      });
  }
  function fields() {
    get<HTMLElement>("#interests").hidden = audience.value === "channel";
    recipients.disabled = audience.value !== "selected";
    get<HTMLElement>("[data-recipients]").hidden = recipients.disabled;
    offer.disabled = audience.value === "channel";
    get<HTMLElement>("[data-exclude]").hidden = offer.disabled;
  }
  audience.onchange = fields;
  function read() {
    const offerId = offer.value.trim();
    const target =
      audience.value === "channel"
        ? { kind: "channel" }
        : {
            kind: "broadcast",
            ...(tag.value.trim() ? { source: tag.value.trim() } : {}),
            ...(issued.value.trim()
              ? { publicationId: issued.value.trim() }
              : {}),
            ...(topic.value.trim() ? { topic: topic.value.trim() } : {}),
            ...(exclude.checked ? { excludeClub: true } : {}),
            ...(waitlist.checked ? { waitlist: true } : {}),
            recipients:
              audience.value === "all"
                ? "all"
                : recipients.value.split(/[,\s]+/).filter(Boolean),
            ...(offerId ? { offerId } : {}),
          };
    const parsed = messageDraft.safeParse({
      title: title.value,
      target,
      body: editor.read(),
      sendAt: !clock.value
        ? null
        : clock.value === local(originalTime) ||
            clock.value + ":00" === local(originalTime)
          ? originalTime
          : new Date(clock.value).toISOString(),
    });
    if (!parsed.success)
      throw new Error(
        "Проверь название, Telegram ID, код предложения и время.",
      );
    return parsed.data;
  }
  function saved() {
    if (!revision || baseline !== JSON.stringify(read()))
      throw new Error("Сначала сохрани сообщение.");
    return { id, expectedRevision: revision };
  }
  function showHistory(
    selected: number,
    rows?: z.infer<typeof edition>["history"],
  ) {
    const options =
      rows?.map(
        (i) =>
          new Option(
            "Редакция " + i.revision + " · " + when(i.savedAt),
            String(i.revision),
          ),
      ) ?? [];
    if (!selected) options.push(new Option("Нет редакций", ""));
    else if (!options.some((o) => o.value === String(selected))) {
      options.unshift(new Option("Редакция " + selected, String(selected)));
    }
    revisions.replaceChildren(...options);
    openedRevision = selected;
    revisions.value = selected ? String(selected) : "";
  }
  function display(item?: z.infer<typeof edition>, base?: number) {
    invalidate();
    form.reset();
    const draft = item?.draft;
    id = item?.id ?? crypto.randomUUID();
    // Opening history does not acknowledge a concurrent edit in another client.
    revision = base ?? item?.revision ?? 0;
    baseline = item && item.revision === revision ? JSON.stringify(draft) : "";
    title.value = draft?.title ?? "";
    originalTime = draft?.sendAt ?? null;
    clock.value = local(originalTime);
    const target = draft?.target;
    audience.value =
      target?.kind === "channel"
        ? "channel"
        : target?.recipients === "all"
          ? "all"
          : "selected";
    const filters = target?.kind === "broadcast" ? target : undefined;
    tag.value = filters?.source ?? "";
    issued.value = filters?.publicationId ?? "";
    topic.value = filters?.topic ?? "";
    exclude.checked = filters?.excludeClub ?? false;
    waitlist.checked = filters?.waitlist ?? false;
    if (target?.kind === "broadcast") {
      recipients.value =
        target.recipients === "all" ? "" : target.recipients.join(", ");
      offer.value = target.offerId ?? "";
    }
    fields();
    editor.reset(draft?.body ?? { text: "" });
    posts.value = item?.id ?? "";
    showHistory(item?.revision ?? 0, item?.history);
    cancel.hidden =
      !item?.operation || item.cancelled || item.revision !== revision;
    if (item?.operation) operation.value = item.operation;
    result.textContent = !item
      ? ""
      : item.revision !== revision
        ? "Открыта ранняя редакция. Сохрани её как новую, чтобы продолжить."
        : item.cancelled
          ? "Отменено. Для новой отправки сохрани новую редакцию."
          : item.operation
            ? "Отправка уже подтверждена. Код для проверки статуса указан ниже."
            : "Открыта редакция " + revision + ".";
  }
  async function refresh() {
    const rows = list.parse((await request({ action: "messages" })).messages);
    posts.replaceChildren(
      new Option("Новое сообщение", ""),
      ...rows.map(
        (p) =>
          new Option(
            p.title +
              " · " +
              (p.target === "channel" ? "канал" : "рассылка") +
              " · " +
              (p.cancelled
                ? "отменено"
                : p.operation
                  ? p.sendAt
                    ? when(p.sendAt)
                    : "подтверждено"
                  : "черновик"),
            p.id,
          ),
      ),
    );
    posts.value = revision ? id : "";
  }
  async function open(key: string, version?: number) {
    invalidate();
    try {
      const item = key
        ? edition.parse(
            await request({ action: "message", id: key, revision: version }),
          )
        : undefined;
      display(item, version === undefined ? undefined : revision);
    } catch {
      posts.value = revision ? id : "";
      revisions.value = openedRevision ? String(openedRevision) : "";
      throw new Error(
        "Не удалось открыть выбранное сообщение. Осталась предыдущая редакция. Проверь отправку заново.",
      );
    }
  }
  posts.onchange = () => execute(() => open(posts.value));
  revisions.onchange = () => execute(() => open(id, Number(revisions.value)));
  get("#message-new").onclick = () => {
    if (!busy) {
      display();
      revisions.disabled = true;
      title.focus();
    }
  };
  get("#message-reload").onclick = () =>
    execute(async () => {
      invalidate();
      await refresh();
      await open(id);
    });
  form.addEventListener("input", () => {
    invalidate();
    result.textContent = "";
  });
  form.onsubmit = (event) => {
    event.preventDefault();
    execute(async () => {
      invalidate();
      const draft = read();
      const data = await request({
        action: "compose",
        id,
        expectedRevision: revision,
        draft,
      });
      revision = z.int().positive().parse(data.revision);
      baseline = JSON.stringify(draft);
      originalTime = draft.sendAt;
      cancel.hidden = true;
      const previous = [...posts.options].find((o) => o.value === id);
      const option = new Option(draft.title + " · черновик", id);
      if (previous) previous.replaceWith(option);
      else posts.add(option);
      posts.value = id;
      showHistory(revision);
      const saved = "Сохранена редакция " + revision + ". ";
      try {
        await refresh();
        const latest = edition.parse(await request({ action: "message", id }));
        showHistory(revision, latest.history);
        result.textContent =
          saved + "Подтверждение отправки требуется отдельно.";
      } catch {
        result.textContent =
          saved +
          "История недоступна. Открой сохранённое, чтобы перечитать список редакций.";
      }
    });
  };

  function test(target: "owner" | "preview") {
    execute(async () => {
      const version = saved();
      const key = JSON.stringify([version, target]);
      if (trial?.key !== key) trial = { key, operationId: crypto.randomUUID() };
      operation.value = trial.operationId;
      await request({
        action: "trial",
        ...version,
        target,
        operationId: trial.operationId,
      });
      trial = undefined;
      result.textContent =
        "Проба поставлена в очередь. Проверь статус по коду ниже.";
    });
  }
  get("#message-trial").onclick = () => test("owner");
  get("#channel-trial").onclick = () => test("preview");
  get("#message-review").onclick = () =>
    execute(async () => {
      invalidate();
      const version = saved();
      const response = await request({ action: "review", ...version });
      const approval = messageApproval.parse(response.approval);
      const draft = messageDraft.parse(response.draft);
      if (
        JSON.stringify(read()) !== JSON.stringify(draft) ||
        (draft.target.kind === "broadcast" &&
          draft.target.recipients !== "all" &&
          approval.eligible?.length !== approval.audience) ||
        approval.id !== id ||
        approval.revision !== revision
      )
        throw new Error(
          "Сначала сохрани изменения и проверь отправку ещё раз.",
        );
      plan = { approval, operationId: crypto.randomUUID() };
      reviewMessage(
        get("#message-exact"),
        get("#message-summary"),
        approval,
        draft,
      );
      panel.hidden = false;
      panel.scrollIntoView({ block: "center" });
    });
  consent.onchange = () => {
    submit.disabled = !plan || !consent.checked;
  };
  submit.onclick = () =>
    execute(async () => {
      if (!plan || !consent.checked) return;
      const version = saved();
      const command = {
        action: "confirm",
        ...version,
        ...plan,
        confirmed: true,
      } as const;
      operation.value = plan.operationId;
      submit.disabled = true;
      try {
        await request(command);
      } catch (error) {
        if (plan && consent.checked) submit.disabled = false;
        throw error;
      }
      invalidate();
      cancel.hidden = false;
      result.textContent = "Передано в очередь. Проверь статус по коду ниже.";
      await refresh();
    });
  cancel.onclick = () =>
    execute(async () => {
      if (
        !revision ||
        !window.confirm(
          "Остановить оставшиеся отправки редакции " +
            revision +
            "? Уже доставленные сообщения сохранятся.",
        )
      )
        return;
      await request({
        action: "cancelMessage",
        id,
        expectedRevision: revision,
      });
      invalidate();
      cancel.hidden = true;
      result.textContent = "Оставшиеся отправки отменены.";
      await refresh();
    });
  display();
  execute(refresh);
}
