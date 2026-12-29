import { copyText } from "./copy-text.js";
import { linkRefusal } from "./link-refusals.js";
import { chosen, linkCommand } from "./personal-link-form.js";
import { price } from "../../packages/contracts/club-agreement.js";
import { currentClubPlans } from "../../packages/contracts/commerce.js";

const path = "/api/v1/commerce/personal-links";
const failed = "Что-то пошло не так. Обнови страницу и проверь список.";
const signIn = "Войди снова как автор и повтори.";
const moment = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "short",
});
const offset = () =>
  moment.formatToParts().find((p) => p.type === "timeZoneName")!.value;
for (const time of document.querySelectorAll<HTMLTimeElement>(
  "[data-local-time]",
))
  time.textContent = moment.format(new Date(time.dateTime));

/** The answer of the server, or null when it is not known whether the command was carried out. */
async function send(route: string, body: unknown) {
  const reply = await fetch(route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!reply || reply.status >= 500) return null;
  const answer = (await reply.json().catch(() => null)) as {
    id?: string;
    error?: string;
  } | null;
  if (reply.ok) return answer?.id ? { id: answer.id } : null;
  return {
    refusal:
      reply.status === 401 || reply.status === 403
        ? signIn
        : linkRefusal(answer?.error ?? ""),
  };
}
const statusOf = (element: Element) =>
  element.querySelector<HTMLElement>("[data-status]")!;
function show(status: HTMLElement, text: string, error = false) {
  status.textContent = text;
  status.toggleAttribute("data-error", error);
}

const form = document.querySelector<HTMLFormElement>("[data-new-link]");
if (form) start(form);
function start(form: HTMLFormElement) {
  // One number for one filled form: a second press or a repeat after a lost answer gets the
  // same link. A changed form is a new command.
  let request = "";
  let filled = "";
  const status = statusOf(form);
  const button = form.querySelector<HTMLButtonElement>(".btn.pri")!;

  function sync() {
    for (const block of form.querySelectorAll<HTMLElement>("[data-when]")) {
      // Outer blocks come first, so a choice inside a closed one is already absent.
      const fields = new FormData(form);
      const fits = block.dataset.when!.split(" ").every((condition) => {
        const [name, values] = condition.split("=") as [string, string];
        return chosen(fields, name).some((value) =>
          values.split("|").includes(value),
        );
      });
      block.hidden = !fits;
      if (block instanceof HTMLFieldSetElement) block.disabled = !fits;
    }
    const fields = new FormData(form);
    const courses = chosen(fields, "part").filter((value) =>
      value.startsWith("course:"),
    );
    const title = form.querySelector<HTMLElement>("[data-several]");
    if (title) title.hidden = courses.length < 2;
    const materials =
      Number(fields.get("price")) - Number(fields.get("support"));
    form.querySelector("[data-materials]")!.textContent =
      materials > 0
        ? `За материалы и сообщество останется ${price(Math.round(materials * 100))}.`
        : "";
    const until = new Date(chosen(fields, "until")[0] ?? "");
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    form.querySelector("[data-zone]")!.textContent = isNaN(+until)
      ? `Твоё время – ${offset()}, ${timeZone}.`
      : `Закроется ${moment.format(until)}, ${timeZone}.`;
  }
  /** The offer already says what it opens. The author can change it below. */
  function takeOffer(id: string) {
    const offer = form.querySelector<HTMLElement>(`[data-offer="${id}"]`);
    if (!offer) return;
    const parts = JSON.parse(offer.dataset.parts!) as {
      kind: string;
      id: string;
      days: number | null;
    }[];
    const included = new Map(
      parts.map((p) => [`${p.kind}:${p.id.toLowerCase()}`, p.days]),
    );
    for (const box of form.querySelectorAll<HTMLInputElement>(
      '[name="part"]',
    )) {
      const days = included.get(box.value);
      box.checked = days !== undefined;
      if (days === undefined) continue;
      const block = box.closest(".pl-part")!;
      block.querySelector("select")!.value = days === null ? "forever" : "days";
      if (days !== null)
        block.querySelector<HTMLInputElement>('[type="number"]')!.value =
          String(days);
    }
    // The share of support is the author's to name: only a zero is taken without asking.
    form.querySelector<HTMLInputElement>('[name="support"]')!.value =
      offer.dataset.support === "0" ? "0" : "";
  }
  function change(event: Event) {
    show(status, "");
    if (event.type === "change") {
      const field = event.target as HTMLSelectElement;
      if (field.name === "source") takeOffer(field.value);
    }
    sync();
  }
  form.addEventListener("input", change);
  form.addEventListener("change", change);
  sync();

  async function create() {
    const fields = new FormData(form);
    const content = JSON.stringify(linkCommand("", fields));
    if (content !== filled) {
      filled = content;
      request = crypto.randomUUID();
    }
    const command = linkCommand(request, fields);
    if ("error" in command) return show(status, command.error, true);
    button.disabled = true;
    show(status, "Создаём ссылку…");
    const answer = await send(path, command);
    button.disabled = false;
    if (!answer)
      return show(
        status,
        "Ответ не пришёл. Нажми «Создать ссылку» ещё раз, ничего не меняя: второй ссылки не будет.",
        true,
      );
    if ("refusal" in answer) return show(status, answer.refusal, true);
    // The browser can keep this page for the Back button: its form starts anew.
    form.reset();
    filled = "";
    show(status, "");
    sync();
    const url = new URL(location.href);
    url.searchParams.set("created", answer.id);
    url.hash = "";
    location.assign(url);
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!button.disabled) create().catch(() => show(status, failed, true));
  });
}

const created = document.querySelector<HTMLElement>(".pl-created [data-copy]");
created?.focus();

async function copy(button: HTMLElement) {
  const label = button.querySelector("span")!;
  const status = statusOf(button.closest(".card")!);
  if (await copyText(button.dataset.copy!)) {
    label.textContent = "Скопировано";
    show(status, "");
    window.setTimeout(() => (label.textContent = "Скопировать ссылку"), 2600);
  } else show(status, `Скопируй адрес вручную: ${button.dataset.copy}`, true);
  button.focus();
}
async function disable(button: HTMLButtonElement) {
  if (
    !window.confirm(
      "Отключить ссылку? Купить по ней больше не получится, включить её обратно нельзя. Уже начатая оплата может пройти.",
    )
  )
    return;
  const card = button.closest<HTMLElement>("[data-link]")!;
  button.disabled = true;
  const answer = await send(`${path}/disable?plans=${currentClubPlans}`, {
    link: card.dataset.link,
  });
  if (answer && "id" in answer) {
    // The address of a link that is over is not offered for copying again.
    const url = new URL(location.href);
    url.searchParams.delete("created");
    history.replaceState(null, "", url);
    return location.reload();
  }
  button.disabled = false;
  show(
    statusOf(card),
    answer?.refusal ?? "Ответ не пришёл. Нажми «Отключить» ещё раз.",
    true,
  );
}
document.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("[data-copy],[data-disable]")
      : null;
  if (!button || button.disabled) return;
  const status = statusOf(button.closest(".card")!);
  (button.dataset.copy ? copy(button) : disable(button)).catch(() =>
    show(status, failed, true),
  );
});
