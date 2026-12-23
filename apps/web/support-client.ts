import type {
  SupportCommand,
  SupportList,
  StudentDirectory,
} from "../../packages/contracts/support.js";

type ListCommand = Extract<SupportCommand, { action: "list" | "students" }>;

function byId<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

function readField(form: FormData, field: string) {
  const value = form.get(field);
  return typeof value === "string" ? value : "";
}

async function post(path: string, body: unknown) {
  return fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function errorCode(reply: Response) {
  const body: unknown = await reply.json();
  return body && typeof body === "object" && "error" in body
    ? body.error
    : undefined;
}

function accessMessage(status: number) {
  if (status === 401) return "Войди снова, чтобы продолжить.";
  if (status === 403) return "Это действие доступно автору.";
  return "";
}

function showStatus(element: HTMLElement, text: string, error = false) {
  element.textContent = text;
  element.toggleAttribute("data-error", error);
}

function bindForm(
  form: HTMLFormElement,
  submit: (fields: FormData) => Promise<void>,
  feedback: HTMLElement,
) {
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!button || button.disabled) return;
    button.disabled = true;
    showStatus(feedback, "Выполняется…");
    submit(new FormData(form))
      .catch(() =>
        showStatus(
          feedback,
          "Не удалось получить ответ. Попробуй ещё раз.",
          true,
        ),
      )
      .finally(() => {
        button.disabled = false;
      });
  });
}

function part(cls: string, text: string, tag = "span") {
  const element = document.createElement(tag);
  element.className = cls;
  element.textContent = text;
  return element;
}
function tableRow(columns: string, href?: string) {
  const row = document.createElement(href ? "a" : "div");
  row.className = href ? "tr" : "tr th";
  row.style.setProperty("--cols", columns);
  if (row instanceof HTMLAnchorElement && href) row.href = href;
  return row;
}
function cell(...children: HTMLElement[]) {
  const element = part("tcell", "");
  element.append(...children);
  return element;
}
function lines(title: string, ...details: HTMLElement[]) {
  const element = part("rt", "");
  element.append(part("rtt adm-cut", title), ...details);
  return element;
}
const orderColumns = "1.8fr 1.4fr 1fr auto";
function orderHead() {
  const head = tableRow(orderColumns);
  for (const name of ["Заказ", "Покупатель", "Сумма", "Состояние"])
    head.append(part("", name));
  return head;
}
function orderCard(order: SupportList["orders"][number]) {
  const row = tableRow(orderColumns, "/author/support/" + order.id);
  const email = order.email ?? "Без почты";
  const money = new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: order.currency,
  }).format(order.amount / 100);
  const [tone, status] = order.refunded
    ? ["err", "Доступ по покупке отозван"]
    : order.issued
      ? ["ok", "Доступ выдан"]
      : order.paid
        ? ["draft", "Выдача ожидается"]
        : ["line", "Ожидается оплата"];
  row.append(
    cell(
      lines(
        order.title,
        part("rts only-m", `${email} · ${money}`),
        part("rts adm-cut", order.id),
      ),
    ),
    part("c2 hide-m adm-cut", email),
    part("c3 hide-m", money),
    part("badge " + tone, status),
  );
  return row;
}

const studentColumns = "1.8fr 1fr";
function studentHead() {
  const head = tableRow(studentColumns);
  head.append(part("", "Ученик"), part("", "Telegram"));
  return head;
}
function studentLink(
  student: StudentDirectory["students"][number],
  selected: string,
) {
  const title = student.email ?? "Telegram " + student.telegram;
  const row = tableRow(
    studentColumns,
    "/author/support/students/" + encodeURIComponent(student.accountId),
  );
  if (student.accountId === selected) {
    row.style.background = "var(--sec)";
    row.setAttribute("aria-current", "true");
  }
  const state = part("c2", "");
  state.append(
    student.telegram
      ? part("badge", "Привязан")
      : part("badge line", "Не подключён"),
  );
  row.append(
    cell(
      part("av", title.charAt(0).toUpperCase()),
      lines(title, part("rts adm-cut", student.accountId)),
    ),
    state,
  );
  return row;
}
function startSearch(form: HTMLFormElement) {
  const action = form.dataset.list === "students" ? "students" : "list";
  const noun = action === "students" ? "учеников" : "заказов";
  const results = byId("support-orders");
  const selected = results.dataset.selected ?? "";
  const feedback = byId("search-status");
  const nextButton = byId<HTMLButtonElement>("next-orders");
  const previousButton = byId<HTMLButtonElement>("previous-orders");
  const searchButton = form.querySelector<HTMLButtonElement>(
    "button[type=submit]",
  );
  let current: ListCommand = { action };
  let history: ListCommand[] = [];
  let nextCursor: string | null = null;

  async function load(command: ListCommand, previous: ListCommand[]) {
    if (searchButton?.disabled) return;
    if (searchButton) searchButton.disabled = true;
    previousButton.disabled = nextButton.disabled = true;
    feedback.classList.remove("adm-sr");
    showStatus(feedback, `Загружаем список ${noun}…`);
    try {
      const reply = await post("/api/v1/support", command);
      if (!reply.ok) {
        if (reply.status === 401 || reply.status === 403) {
          results.replaceChildren();
          previousButton.hidden = nextButton.hidden = true;
        }
        showStatus(
          feedback,
          accessMessage(reply.status) || `Не удалось загрузить список ${noun}.`,
          true,
        );
        return;
      }
      const result = (await reply.json()) as SupportList | StudentDirectory;
      current = command;
      history = previous;
      nextCursor = result.nextCursor;
      const cards =
        "students" in result
          ? result.students.map((s) => studentLink(s, selected))
          : result.orders.map(orderCard);
      const table = part("tbl", "", "div");
      table.append(
        "students" in result ? studentHead() : orderHead(),
        ...cards,
      );
      results.replaceChildren(...(cards.length ? [table] : []));
      // The table speaks for itself; its size is announced, not drawn.
      feedback.classList.toggle("adm-sr", cards.length > 0);
      previousButton.hidden = history.length === 0;
      nextButton.hidden = nextCursor === null;
      showStatus(
        feedback,
        cards.length
          ? `На странице ${noun}: ${cards.length}`
          : "Поиск не дал результатов.",
      );
    } catch {
      showStatus(
        feedback,
        `Не удалось загрузить список ${noun}. Попробуй ещё раз.`,
        true,
      );
    } finally {
      if (searchButton) searchButton.disabled = false;
      previousButton.disabled = nextButton.disabled = false;
    }
  }

  function requestPage(command: ListCommand, previous: ListCommand[]) {
    load(command, previous).catch(() =>
      showStatus(feedback, `Не удалось загрузить список ${noun}.`, true),
    );
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = new FormData(form);
    const query = readField(fields, "query").trim();
    const status = readField(fields, "status") as Extract<
      ListCommand,
      { action: "list" }
    >["status"];
    requestPage(
      {
        action,
        ...(query ? { query } : {}),
        ...(status ? { status } : {}),
      },
      [],
    );
  });
  nextButton.addEventListener("click", () => {
    if (nextCursor)
      requestPage({ ...current, cursor: nextCursor }, [...history, current]);
  });
  previousButton.addEventListener("click", () => {
    const previous = history.at(-1);
    if (previous) requestPage(previous, history.slice(0, -1));
  });
  for (const field of form.elements)
    if (field instanceof HTMLInputElement && field.type === "radio")
      field.addEventListener("change", () => form.requestSubmit());
  const initial = readField(new FormData(form), "query").trim();
  requestPage(initial ? { ...current, query: initial } : current, []);
}

const search = document.querySelector<HTMLFormElement>("#support-search");
if (search) startSearch(search);

for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-refresh]",
)) {
  button.addEventListener("click", () => location.reload());
}

for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-email-refusal]",
)) {
  const feedback = form.querySelector<HTMLElement>("[role=status]");
  if (!feedback) continue;
  bindForm(
    form,
    async (fields) => {
      if (!fields.has("receivedByEmail")) return;
      const response = await post("/api/v1/support", {
        action: "refuseCharges",
        id: readField(fields, "id"),
        parent: form.dataset.emailRefusal,
        receivedByEmail: true,
      });
      if (!response.ok) {
        showStatus(
          feedback,
          accessMessage(response.status) ||
            "Не удалось подтвердить запрет. Проверь состояние заказа и повтори.",
          true,
        );
        return;
      }
      location.reload();
    },
    feedback,
  );
}

for (const form of document.querySelectorAll<HTMLFormElement>(".refund-form")) {
  const feedback = form.querySelector<HTMLElement>("[role=status]");
  if (!feedback) continue;
  bindForm(
    form,
    async (fields) => {
      const attempt = readField(fields, "attempt");
      const external = readField(fields, "external_id");
      const reply = await post(
        "/api/v1/support",
        attempt
          ? {
              action: "verifyProdamus",
              attempt,
              amount: Number(readField(fields, "amount")),
              verified: fields.has("verified"),
              ...(external
                ? { outcome: "refunded", externalId: external }
                : { outcome: "closed" }),
            }
          : {
              action: "refund",
              connection: readField(fields, "connection"),
              external_id: readField(fields, "external_id"),
            },
      );
      if (!reply.ok) {
        showStatus(
          feedback,
          accessMessage(reply.status) ||
            "Не удалось получить статус возврата. Проверь платёж перед повтором.",
          true,
        );
        return;
      }
      location.reload();
    },
    feedback,
  );
}

const begin = document.querySelector<HTMLFormElement>("#begin-recovery");
const beginFeedback = begin?.querySelector<HTMLElement>("[role=status]");
if (begin && beginFeedback) {
  const keys = new Map<string, string>();
  bindForm(
    begin,
    async (fields) => {
      const email = readField(fields, "email").trim().toLowerCase();
      const idempotencyKey = keys.get(email) ?? crypto.randomUUID();
      keys.set(email, idempotencyKey);
      const reply = await post("/api/v1/support", {
        action: "recover",
        ...(fields.has("accountId")
          ? { accountId: readField(fields, "accountId") }
          : { id: readField(fields, "id") }),
        email,
        idempotencyKey,
        independentlyVerified: true,
      });
      if (reply.ok) {
        const result = (await reply.json()) as { state: "pending" | "done" };
        showStatus(
          beginFeedback,
          result.state === "done"
            ? "Кабинет уже восстановлен."
            : "Код отправлен. Покупатель получит ссылку в письме.",
        );
        return;
      }
      const code = await errorCode(reply);
      if (code === "expired") {
        keys.delete(email);
        showStatus(beginFeedback, "Код истёк. Запроси новый.", true);
        return;
      }
      if (code === "conflict") {
        showStatus(
          beginFeedback,
          "Адрес занят или данные кабинета изменились. Проверь новый адрес.",
          true,
        );
        return;
      }
      if (code === "rate_limited") {
        showStatus(
          beginFeedback,
          "Слишком много запросов. Попробуй позже.",
          true,
        );
        return;
      }
      if (code === "purchase_required" || reply.status === 404) {
        showStatus(
          beginFeedback,
          "Кабинет недоступен для восстановления.",
          true,
        );
        return;
      }
      showStatus(
        beginFeedback,
        accessMessage(reply.status) ||
          "Не удалось отправить код. Попробуй ещё раз.",
        true,
      );
    },
    beginFeedback,
  );
}

const confirmation =
  document.querySelector<HTMLFormElement>("#confirm-recovery");
if (confirmation) {
  const feedback = byId("recovery-status");
  bindForm(
    confirmation,
    async (fields) => {
      const reply = await post("/api/v1/auth/recovery/confirm", {
        id: readField(fields, "id"),
        code: readField(fields, "code"),
      });
      if (reply.ok) {
        const result = (await reply.json()) as { state: "done" | "pending" };
        if (result.state !== "done") throw new Error("Recovery is pending");
        confirmation.reset();
        confirmation.hidden = true;
        const signIn = byId("recovery-sign-in");
        signIn.hidden = false;
        showStatus(feedback, "Кабинет восстановлен. Войди по новому адресу.");
        signIn.focus();
        return;
      }
      const code = await errorCode(reply);
      if (code === "invalid_code") {
        showStatus(feedback, "Код не подошёл. Сверь его с письмом.", true);
      } else if (code === "expired" || code === "conflict") {
        confirmation.reset();
        confirmation.hidden = true;
        showStatus(
          feedback,
          code === "expired"
            ? "Код больше не действует. Обратись в поддержку за новым."
            : "Кабинет не изменился. Обратись в поддержку.",
          true,
        );
      } else {
        showStatus(
          feedback,
          "Не удалось подтвердить код. Попробуй ещё раз.",
          true,
        );
      }
    },
    feedback,
  );
}

for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-student-action]",
)) {
  const feedback = form.querySelector<HTMLElement>("[role=status]")!;
  const keys = new Map<string, string>();
  bindForm(
    form,
    async (fields) => {
      const args = Object.fromEntries(fields.entries());
      const fingerprint = JSON.stringify(args);
      const idempotencyKey = keys.get(fingerprint) ?? crypto.randomUUID();
      keys.set(fingerprint, idempotencyKey);
      const action = form.dataset.studentAction;
      const reply = await post("/api/v1/support", {
        action,
        accountId: form.dataset.account,
        ...args,
        ...(action === "revoke" ? {} : { idempotencyKey }),
      });
      if (!reply.ok) {
        showStatus(
          feedback,
          accessMessage(reply.status) || "Не удалось выполнить действие.",
          true,
        );
        return;
      }
      location.reload();
    },
    feedback,
  );
}
const notices = document.querySelector<HTMLFormElement>("#owner-notices");
if (notices) {
  const form = notices;
  const sales = form.elements.namedItem("sales") as HTMLInputElement;
  const renewals = form.elements.namedItem("renewals") as HTMLInputElement;
  const feedback = form.querySelector<HTMLElement>("[role=status]")!;
  const button = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  post("/api/v1/support", { action: "preferences" })
    .then(async (response) => {
      if (!response.ok) throw Error();
      const settings = (await response.json()) as {
        sales: boolean;
        renewals: boolean;
      };
      sales.checked = settings.sales;
      renewals.checked = settings.renewals;
      sales.disabled = renewals.disabled = button.disabled = false;
    })
    .catch(() => showStatus(feedback, "Не удалось загрузить настройки.", true));
  bindForm(
    form,
    async () => {
      const response = await post("/api/v1/support", {
        action: "preferences",
        update: { sales: sales.checked, renewals: renewals.checked },
      });
      showStatus(
        feedback,
        response.ok
          ? "Настройки сохранены."
          : "Не удалось сохранить настройки.",
        !response.ok,
      );
    },
    feedback,
  );
}

for (const form of document.querySelectorAll<HTMLFormElement>(
  "form[data-grant]",
)) {
  const button = form.querySelector<HTMLButtonElement>("button")!;
  const preview = form.querySelector<HTMLElement>("[data-preview]")!;
  const status = form.querySelector<HTMLElement>("[role=status]")!;
  const mode = form.querySelector<HTMLSelectElement>("[name=mode]");
  const start = form.querySelector<HTMLInputElement>("[name=start]");
  if (start)
    start.valueAsNumber =
      Math.floor(
        (Date.now() - new Date().getTimezoneOffset() * 60000) / 60000,
      ) * 60000;
  let generation = 0;
  let confirmation: Record<string, unknown> | undefined;
  function reset() {
    generation++;
    confirmation = undefined;
    preview.replaceChildren();
    button.textContent = "Проверить выдачу";
    for (const section of form.querySelectorAll<HTMLElement>("[data-mode]"))
      section.hidden = section.dataset.mode !== mode?.value;
    showStatus(status, "");
  }
  form.addEventListener("input", reset);
  bindForm(
    form,
    async (fields) => {
      const current = generation;
      const account = form.dataset.grant!;
      if (confirmation) {
        const response = await post("/api/v1/support", confirmation);
        if (!response.ok) {
          if (response.status === 409) reset();
          showStatus(
            status,
            accessMessage(response.status) ||
              "Не удалось подтвердить выдачу. Проверь условия ещё раз.",
            true,
          );
          return;
        }
        const result = (await response.json()) as {
          issued: { accountId: string }[];
        };
        if (
          result.issued.length === 1 &&
          result.issued[0]!.accountId === account
        ) {
          location.reload();
          return;
        }
        confirmation = undefined;
        button.hidden = true;
        preview.replaceChildren();
        for (const row of result.issued) {
          const link = document.createElement("a");
          link.href =
            "/author/support/students/" + encodeURIComponent(row.accountId);
          link.textContent = "Открыть карточку · " + row.accountId;
          preview.append(link);
        }
        showStatus(
          status,
          "Выдач выполнено · " +
            result.issued.length +
            ". Обнови страницу для новой выдачи.",
        );
        return;
      }
      const file = fields.get("file");
      if (
        mode?.value === "file" &&
        (!(file instanceof File) || !file.size || file.size > 52000)
      ) {
        showStatus(status, "Выбери текстовый файл до 52 КБ.", true);
        return;
      }
      const recipients =
        mode?.value === "file" && file instanceof File
          ? { file: await file.text() }
          : mode?.value === "list"
            ? {
                list: readField(fields, "list")
                  .split(/\r?\n/)
                  .map((entry) => entry.trim())
                  .filter(Boolean),
              }
            : mode?.value === "filter"
              ? {
                  query: readField(fields, "query"),
                  contact: readField(fields, "contact"),
                }
              : { list: [account] };
      const days = readField(fields, "days");
      const basis = readField(fields, "basis");
      const input = {
        offer: readField(fields, "offer"),
        ...(basis ? { basis } : {}),
        reason: readField(fields, "reason"),
        days: days ? Number(days) : null,
        startsAt: start
          ? new Date(start.value).toISOString()
          : new Date().toISOString(),
        recipients,
      };
      const response = await post("/api/v1/support", {
        action: "previewGrant",
        ...input,
      });
      if (current !== generation) return;
      if (!response.ok) {
        showStatus(
          status,
          accessMessage(response.status) ||
            "Проверь продукт, причину, срок и список до 50 получателей.",
          true,
        );
        return;
      }
      const result =
        (await response.json()) as import("../../packages/contracts/support.js").GrantPreview;
      if (current !== generation) return;
      const date = (value: string | null) =>
        value ? new Date(value).toLocaleString("ru-RU") : "бессрочно";
      preview.replaceChildren(
        part("rtt", result.title + " · " + result.reason),
        part("rts", result.summary + " · " + result.offer),
        part(
          "rts",
          basis
            ? "Продление на " + days + " дн."
            : "Начало · " + date(result.startsAt),
        ),
      );
      for (const row of result.rows) {
        const identity = [
          row.email,
          row.telegram && "Telegram " + row.telegram,
          row.accountId,
        ]
          .filter(Boolean)
          .join(" · ");
        const recipient = part("rt", "");
        recipient.append(
          part("rtt", identity),
          part(
            "rts",
            row.previous.length
              ? "Уже есть доступ · " + row.previous.map(date).join(", ")
              : "Действующего доступа нет",
          ),
          ...(row.viaClub ? [part("rts", "Курс доступен через клуб")] : []),
          ...row.scheduled.map((t) =>
            part(
              "rts",
              "Запланировано с " +
                date(t.startsAt) +
                (t.expires ? " до " + date(t.expires) : " бессрочно"),
            ),
          ),
          part("rts", "Новый срок · " + date(row.expires)),
          ...(row.nextDue
            ? [part("rts", "Следующее списание · " + date(row.nextDue))]
            : []),
        );
        preview.append(recipient);
      }
      if (result.conflicts.length) {
        showStatus(status, result.conflicts.join(". "), true);
        return;
      }
      confirmation = {
        ...input,
        action: "applyGrant",
        token: result.token,
        idempotencyKey: crypto.randomUUID(),
      };
      button.textContent = "Подтвердить выдачу";
      showStatus(
        status,
        "Получателей · " +
          result.rows.length +
          ". Сверь изменения перед подтверждением.",
      );
    },
    status,
  );
}
