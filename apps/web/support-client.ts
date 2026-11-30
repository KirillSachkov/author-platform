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

function orderCard(order: SupportList["orders"][number]) {
  const article = document.createElement("article");
  article.className = "panel";
  const link = document.createElement("a");
  link.className = "order-link";
  link.href = "/author/support/" + order.id;
  link.textContent = order.title;
  const customer = document.createElement("p");
  customer.className = "metadata";
  customer.textContent = order.email;
  const number = document.createElement("p");
  number.className = "metadata";
  number.textContent = order.id;
  const details = document.createElement("p");
  const money = new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: order.currency,
  }).format(order.amount / 100);
  const status = order.refunded
    ? "Доступ по покупке отозван"
    : order.issued
      ? "Доступ выдан"
      : order.paid
        ? "Оплата подтверждена, выдача ожидается"
        : "Ожидается оплата";
  details.textContent = `${money} · ${status}`;
  article.append(link, customer, number, details);
  return article;
}

function studentLink(student: StudentDirectory["students"][number]) {
  const article = document.createElement("article");
  article.className = "panel";
  const link = document.createElement("a");
  link.className = "order-link";
  link.href =
    "/author/support/students/" + encodeURIComponent(student.accountId);
  link.textContent = student.email ?? "Telegram " + student.telegram;
  article.append(link);
  const identity = document.createElement("p");
  identity.textContent = student.accountId;
  article.append(identity);
  return article;
}
function startSearch(form: HTMLFormElement) {
  const action = form.dataset.list === "students" ? "students" : "list";
  const noun = action === "students" ? "учеников" : "заказов";
  const results = byId("support-orders");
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
          ? result.students.map(studentLink)
          : result.orders.map(orderCard);
      results.replaceChildren(...cards);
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
  requestPage(current, []);
}

const search = document.querySelector<HTMLFormElement>("#support-search");
if (search) startSearch(search);

for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-refresh]",
)) {
  button.addEventListener("click", () => location.reload());
}

for (const form of document.querySelectorAll<HTMLFormElement>(".refund-form")) {
  const feedback = form.querySelector<HTMLElement>("[role=status]");
  if (!feedback) continue;
  bindForm(
    form,
    async (fields) => {
      const reply = await post("/api/v1/support", {
        action: "refund",
        connection: readField(fields, "connection"),
        external_id: readField(fields, "external_id"),
      });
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
        id: readField(fields, "id"),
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
          "Подтверждённый кабинет по этому заказу недоступен для восстановления.",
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
  const button = form.querySelector<HTMLButtonElement>("button")!;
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
