import {
  resourceCommand,
  resourceRecord,
  type ResourceCommand,
} from "../../packages/contracts/resources.js";

const form = document.querySelector<HTMLFormElement>("#resource-editor")!;
const status = form.querySelector<HTMLElement>('[role="status"]')!;
const id = form.dataset.id!;
const current = { id, version: Number(form.dataset.version) };
let busy = false;
form.oninput = () => {
  for (const button of form.querySelectorAll<HTMLButtonElement>(
    "button[type=button]",
  ))
    button.disabled = true;
  status.textContent = "Сохрани изменения перед публикацией.";
};
function send(command: ResourceCommand) {
  submit(command).catch(() => {
    status.textContent = "Не удалось обновить карточку.";
  });
}
async function submit(command: ResourceCommand) {
  if (busy) return;
  busy = true;
  const buttons = form.querySelectorAll<HTMLButtonElement>(
    "button:not(:disabled)",
  );
  buttons.forEach((b) => (b.disabled = true));
  status.textContent = "Сохраняю…";
  try {
    const response = await fetch("/api/v1/courses/resources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(command),
    });
    if (response.status === 409) {
      status.textContent =
        "Карточка изменилась. Скопируй правки и обнови страницу.";
      return;
    }
    if (!response.ok) throw new Error();
    const saved = resourceRecord.parse(await response.json());
    location.assign("/author/resources?id=" + saved.id);
  } catch {
    status.textContent =
      "Не удалось подтвердить сохранение. Проверь список ресурсов перед повтором.";
  } finally {
    busy = false;
    buttons.forEach((b) => (b.disabled = false));
  }
}
form.onsubmit = (e) => {
  e.preventDefault();
  const values = new FormData(form);
  const draft = {
    ...Object.fromEntries(values),
    topics: values.getAll("topics"),
  };
  const command = resourceCommand.safeParse({
    action: "saveResource",
    ...(id ? { current } : {}),
    draft,
  });
  if (!command.success) {
    status.textContent =
      "Укажи ссылку HTTPS без логина и пароля, название, описание и хотя бы одну тему.";
    return;
  }
  send(command.data);
};
form
  .querySelector("[data-publish]")
  ?.addEventListener("click", () =>
    send({ action: "publishResource", ...current }),
  );
form
  .querySelector("[data-hide]")
  ?.addEventListener("click", () =>
    send({ action: "hideResource", ...current }),
  );
