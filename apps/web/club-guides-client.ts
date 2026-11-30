import {
  guide,
  type Guide,
  type TargetCard,
} from "../../packages/contracts/club-guides.js";
type Section = Guide["draft"]["sections"][number];
const status = document.querySelector<HTMLElement>("[data-editor-status]")!;
async function send(body: unknown) {
  const r = await fetch("/api/v1/courses/club/guides", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok)
    throw new Error(
      r.status === 409
        ? "Версия изменилась. Открой редактор заново."
        : "Не удалось сохранить изменение.",
    );
  const result = guide.safeParse(await r.json());
  if (!result.success) throw new Error("Некорректный ответ редактора.");
  return result.data;
}
function submit(
  form: HTMLFormElement,
  task: (event: SubmitEvent) => Promise<void>,
) {
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (form.ariaBusy === "true") return;
    form.ariaBusy = "true";
    void task(e)
      .catch((err: unknown) => {
        status.textContent =
          err instanceof Error ? err.message : "Сеть недоступна";
      })
      .finally(() => {
        form.ariaBusy = "false";
      });
  });
}
const create = document.querySelector<HTMLFormElement>("[data-new-guide]");
if (create) {
  const kind = create.querySelector<HTMLSelectElement>('[name="kind"]')!;
  kind.onchange = () => {
    create.querySelector<HTMLElement>("[data-scope]")!.hidden =
      kind.value !== "navigation";
  };
}
if (create)
  submit(create, async () => {
    const data = new FormData(create);
    const guide = await send({
      action: "create",
      kind: data.get("kind"),
      scope:
        data.get("kind") === "navigation" ? data.get("scope") || null : null,
      title: data.get("title"),
    });
    location.href = "/club?edit=" + guide.id;
  });
function template<T>(name: string): T {
  return JSON.parse(
    document.querySelector<HTMLTemplateElement>("[data-" + name + "]")!.content
      .textContent,
  ) as T;
}
function button(label: string, act: () => void, disabled = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.disabled = disabled;
  b.onclick = act;
  return b;
}
const editor = document.querySelector<HTMLFormElement>("[data-guide-editor]");
function edit(form: HTMLFormElement) {
  const sections = template<Section[]>("draft");
  const targets = template<TargetCard[]>("targets");
  const list = form.querySelector("[data-sections]")!;
  function controls<T>(array: T[], index: number) {
    const box = document.createElement("div");
    box.className = "guide-controls";
    for (const [delta, label] of [
      [-1, "Выше"],
      [1, "Ниже"],
    ] as const) {
      box.append(
        button(
          label,
          () => {
            const [item] = array.splice(index, 1);
            array.splice(index + delta, 0, item!);
            render();
          },
          !array[index + delta],
        ),
      );
    }
    box.append(
      button("Убрать", () => {
        array.splice(index, 1);
        render();
      }),
    );
    return box;
  }
  const destination =
    form.querySelector<HTMLSelectElement>("[data-destination]")!;
  const search = form.querySelector<HTMLInputElement>("[data-search]")!;
  const choices = form.querySelector<HTMLElement>("[data-choices]")!;
  const names = {
    course: "Курс",
    material: "Материал",
    collection: "Подборка",
    community: "Сообщество",
  };
  function renderChoices() {
    const query = search.value.trim().toLocaleLowerCase("ru");
    choices.replaceChildren();
    for (const target of targets.filter((t) =>
      t.title.toLocaleLowerCase("ru").includes(query),
    )) {
      const choice = button(
        target.title,
        () => {
          const section = sections[destination.selectedIndex];
          if (!section) return;
          section.steps.push({ kind: target.kind, id: target.id });
          render();
        },
        !sections.length,
      );
      const kind = document.createElement("small");
      kind.textContent = names[target.kind];
      choice.append(kind);
      choices.append(choice);
    }
    if (!choices.childElementCount)
      choices.textContent = "Публикации не найдены.";
  }
  search.oninput = renderChoices;
  function render() {
    list.replaceChildren();
    const previous = destination.selectedIndex;
    destination.replaceChildren(
      ...sections.map((section) => new Option(section.title)),
    );
    if (previous >= 0 && sections[previous])
      destination.selectedIndex = previous;
    renderChoices();
    sections.forEach((s, i) => {
      const card = document.createElement("fieldset");
      card.className = "panel";
      const legend = document.createElement("legend");
      legend.textContent = "Раздел " + (i + 1);
      const name = document.createElement("input");
      name.setAttribute("aria-label", "Название раздела");
      name.value = s.title;
      name.maxLength = 200;
      name.required = true;
      name.oninput = () => {
        s.title = name.value;
        destination.options[i]!.textContent = name.value;
      };
      card.append(legend, name, controls(sections, i));
      s.steps.forEach((step, j) => {
        const row = document.createElement("div");
        row.className = "guide-step";
        row.append(
          targets.find((t) => t.id === step.id && t.kind === step.kind)
            ?.title ?? "Недоступная публикация",
          controls(s.steps, j),
        );
        card.append(row);
      });
      list.append(card);
    });
  }
  form.querySelector<HTMLButtonElement>("[data-add-section]")!.onclick = () => {
    sections.push({ title: "Новый раздел", steps: [] });
    render();
  };
  const preview = form.querySelector<HTMLElement>("[data-guide-preview]")!;
  form.querySelector<HTMLButtonElement>("[data-preview]")!.onclick = () => {
    preview.hidden = !preview.hidden;
    preview.replaceChildren();
    if (preview.hidden) return;
    const title = document.createElement("h2");
    title.textContent =
      form.querySelector<HTMLInputElement>('[name="title"]')!.value;
    preview.append(title);
    for (const section of sections) {
      const heading = document.createElement("h3");
      heading.textContent = section.title;
      preview.append(heading);
      const steps = document.createElement("ol");
      for (const step of section.steps) {
        const item = document.createElement("li");
        item.textContent =
          targets.find((t) => t.kind === step.kind && t.id === step.id)
            ?.title ?? "Недоступная публикация";
        steps.append(item);
      }
      preview.append(steps);
    }
  };
  render();
  submit(form, async (e) => {
    const id = form.dataset.id;
    const saved = await send({
      action: "save",
      id,
      version: Number(form.dataset.version),
      draft: { title: new FormData(form).get("title"), sections },
    });
    form.dataset.version = String(saved.version);
    if (e.submitter?.getAttribute("name") === "publish") {
      const published = await send({
        action: "publish",
        id,
        version: saved.version,
      });
      location.href =
        (published.scope
          ? "/courses/" + published.scope + "?published=1"
          : "/club") +
        "#guide-" +
        id;
    } else status.textContent = "Черновик сохранён.";
  });
}
if (editor) edit(editor);
