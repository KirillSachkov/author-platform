import {
  resourceCommand,
  resourceRecord,
  type ResourceCommand,
} from "../../packages/contracts/resources.js";

const form = document.querySelector<HTMLFormElement>("#resource-editor")!;
const status = form.querySelector<HTMLElement>('[role="status"]')!;
const id = form.dataset.id!;
const current = { id, version: Number(form.dataset.version) };
const type = form.querySelector<HTMLSelectElement>('[name="type"]')!;
function fields() {
  const template = type.value === "Шаблон";
  form.querySelector<HTMLInputElement>('[name="url"]')!.required = !template;
  const instruction = form.querySelector<HTMLTextAreaElement>(
    '[name="instruction"]',
  )!;
  const example = form.querySelector<HTMLTextAreaElement>('[name="example"]')!;
  const legacy = form.dataset.legacy === "true";
  example.disabled = !template;
  example.required = template && !legacy;
  example.closest("label")!.hidden = !template;
  instruction.disabled = template && !legacy && !instruction.defaultValue;
  instruction.closest("label")!.hidden = instruction.disabled;
}
fields();
type.onchange = fields;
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
      "Не удалось подтвердить сохранение. Проверь список инструментов перед повтором.";
  } finally {
    busy = false;
    buttons.forEach((b) => (b.disabled = false));
  }
}
form.onsubmit = (e) => {
  e.preventDefault();
  const values = new FormData(form);
  if (!values.get("example")) values.delete("example");
  if (!values.get("url")) values.delete("url");
  const take = (name: string) => {
    const value = values.get(name);
    values.delete(name);
    return typeof value === "string" ? value : "";
  };
  const clear = take("clearOverview");
  const summary = take("summary"),
    kind = take("kind"),
    caption = take("caption");
  const nodes = [take("node0"), take("node1"), take("node2")];
  const repository = take("repository"),
    website = take("website");
  const hasOverview =
    !clear && [summary, caption, ...nodes, repository, website].some(Boolean);
  const draft = {
    ...Object.fromEntries(values),
    topics: values.getAll("topics"),
    ...(hasOverview
      ? {
          overview: {
            summary,
            diagram: { kind, nodes, caption },
            ...(repository ? { repository } : {}),
            ...(website ? { website } : {}),
          },
        }
      : {}),
  };
  const command = resourceCommand.safeParse({
    action: "saveResource",
    ...(id ? { current } : {}),
    ...(clear ? { clearOverview: true } : {}),
    draft,
  });
  if (!command.success) {
    status.textContent = command.error.issues.some((i) =>
      i.path.includes("overview"),
    )
      ? "Проверь описание, три блока и подпись схемы. Ссылки должны быть публичными HTTPS без параметров. Убрать обзор можно флажком удаления."
      : "Проверь название, описание, тему и длину инструкции. Для шаблона нужен полный пример, для других типов – ссылка HTTPS без логина и пароля.";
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
