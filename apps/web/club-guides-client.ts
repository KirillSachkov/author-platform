import {
  guide,
  type Guide,
  type TargetCard,
} from "../../packages/contracts/club-guides.js";
import { carryByTouch } from "./reorder.js";
type Section = Guide["draft"]["sections"][number];
const status = document.querySelector<HTMLElement>('[role="status"]')!;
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
const kindOf = (form: HTMLFormElement) => new FormData(form).get("kind");
if (create) {
  create.addEventListener("change", () => {
    create.querySelector<HTMLElement>("[data-scope]")!.hidden =
      kindOf(create) !== "navigation";
  });
  submit(create, async () => {
    const data = new FormData(create);
    const kind = data.get("kind");
    const guide = await send({
      action: "create",
      kind,
      scope: kind === "navigation" ? data.get("scope") || null : null,
      title: data.get("title"),
    });
    location.href = "/author/guides/" + guide.id;
  });
}
function template<T>(name: string): T {
  return JSON.parse(
    document.querySelector<HTMLTemplateElement>("[data-" + name + "]")!.content
      .textContent,
  ) as T;
}
function icon(name: string) {
  return document
    .querySelector<HTMLTemplateElement>(`[data-icon="${name}"]`)!
    .content.cloneNode(true);
}
function element(tag: string, cls: string, ...children: (Node | string)[]) {
  const node = document.createElement(tag);
  node.className = cls;
  node.append(...children);
  return node;
}
function button(label: string, mark: string, act: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "ib";
  b.style.width = "32px";
  b.setAttribute("aria-label", label);
  b.append(icon(mark));
  b.onclick = act;
  return b;
}
const editor = document.querySelector<HTMLFormElement>("[data-guide-editor]");
function edit(form: HTMLFormElement) {
  const sections = template<Section[]>("draft");
  const targets = template<TargetCard[]>("targets");
  const collection = form.dataset.kind === "collection";
  const list = form.querySelector("[data-sections]")!;
  const title = form.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    '[name="title"]',
  )!;
  const picker = form.querySelector<HTMLDialogElement>("#picker")!;
  const looks =
    template<Record<string, { icon: string; note: string }>>("looks");
  const look = (step: { kind: string; id: string }) =>
    looks[step.kind + step.id] ?? {
      icon: step.kind === "material" ? "text" : step.kind,
      note: "",
    };
  // The section that takes the next chosen publication.
  let destination = 0;
  const search = form.querySelector<HTMLInputElement>("[data-search]")!;
  const choices = form.querySelector<HTMLElement>("[data-choices]")!;
  const count = form.querySelector<HTMLElement>("[data-count]");
  const find = (step: { kind: string; id: string }) =>
    targets.find((t) => t.id === step.id && t.kind === step.kind);
  let sought = "";

  // The handle drags its row by mouse or touch, moves it with the arrow keys and
  // offers the same steps as buttons.
  interface Place {
    array: unknown[];
    index: number;
  }
  let dragged: Place | null = null;
  const places = new WeakMap<Element, Place>();
  // Where the held row would come: the pointer passes the middle of a row of the
  // same list to take its place.
  function landing(target: Element | null, y: number) {
    let row = target?.closest("[data-row]") ?? null;
    while (row && places.get(row)?.array !== dragged?.array)
      row = row.parentElement?.closest("[data-row]") ?? null;
    const over = row && places.get(row);
    if (!row || !over || !dragged) return null;
    const box = row.getBoundingClientRect();
    const after = over.index > dragged.index;
    const half = y - (box.top + box.height / 2);
    const passed = after ? half >= 0 : half <= 0;
    const index = passed ? over.index : over.index + (after ? -1 : 1);
    return index === dragged.index || over.index === dragged.index
      ? null
      : { array: over.array, index, after };
  }
  // The line is on the side of the row where the held one would come.
  function mark(target: Element | null, y = 0) {
    for (const over of list.querySelectorAll(".over"))
      over.classList.remove("over", "end");
    const to = landing(target, y);
    if (!to) return;
    for (const row of list.querySelectorAll("[data-row]")) {
      const place = places.get(row);
      if (place?.array !== to.array || place.index !== to.index) continue;
      row.classList.add("over");
      row.classList.toggle("end", to.after);
    }
  }
  function release() {
    mark(null);
    dragged = null;
    for (const row of list.querySelectorAll(".drag"))
      row.classList.remove("drag");
  }
  function land(target: Element | null, y: number) {
    const to = landing(target, y);
    if (!dragged || !to) return;
    to.array.splice(to.index, 0, ...to.array.splice(dragged.index, 1));
    dragged = null;
    render();
  }
  carryByTouch(list, ".menu.hdl summary", {
    lift: (handle) => {
      const row = handle.closest("[data-row]");
      dragged = (row && places.get(row)) ?? null;
      if (dragged) row?.classList.add("drag");
      return dragged !== null;
    },
    over: mark,
    drop: land,
    release,
  });
  function movable<T>(
    row: HTMLElement,
    array: T[],
    index: number,
    label: string,
    key: string,
  ) {
    const move = (to: number) => {
      if (to < 0 || to >= array.length || to === index) return;
      array.splice(to, 0, ...array.splice(index, 1));
      render();
      list
        .querySelectorAll<HTMLElement>(`[data-row="${key}"] .menu.hdl summary`)
        [to]?.focus();
    };
    row.dataset.row = key;
    places.set(row, { array, index });
    row.addEventListener("dragstart", (event) => {
      event.stopPropagation();
      event.dataTransfer?.setData("text/plain", label);
      dragged = places.get(row) ?? null;
      row.classList.add("drag");
    });
    row.addEventListener("dragend", () => {
      row.draggable = false;
      release();
    });
    row.addEventListener("dragover", (event) => {
      if (dragged?.array !== array) return;
      event.preventDefault();
      mark(row, event.clientY);
    });
    row.addEventListener("dragleave", () => mark(null));
    row.addEventListener("drop", (event) => {
      if (dragged?.array !== array) return;
      event.preventDefault();
      event.stopPropagation();
      land(row, event.clientY);
    });
    const summary = element("summary", "", icon("drag"));
    // Only the handle starts a drag, so the text inside stays selectable.
    summary.addEventListener("pointerdown", (event) => {
      row.draggable = event.pointerType === "mouse";
    });
    summary.setAttribute("aria-label", `Переместить «${label}»`);
    summary.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      event.preventDefault();
      move(index + (event.key === "ArrowUp" ? -1 : 1));
    });
    const action = (text: string, act: () => void, disabled = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.disabled = disabled;
      b.onclick = act;
      return b;
    };
    return element(
      "details",
      "menu hdl",
      summary,
      element(
        "div",
        "menub",
        action("Выше", () => move(index - 1), index === 0),
        action("Ниже", () => move(index + 1), index + 1 === array.length),
        action("Убрать", () => {
          array.splice(index, 1);
          render();
        }),
      ),
    );
  }
  function drop<T>(array: T[], index: number, label: string) {
    return button(`Убрать «${label}»`, "close", () => {
      array.splice(index, 1);
      render();
    });
  }
  function aim(section: number) {
    destination = section;
    for (const [i, card] of [...list.querySelectorAll(".card.part")].entries())
      card.classList.toggle("on", i === section);
  }
  function choose(section: number) {
    aim(section);
    if (matchMedia("(min-width: 1200px)").matches) search.focus();
    else picker.showModal();
  }
  function add(target: TargetCard) {
    if (!sections.length)
      sections.push({ title: title.value.trim() || "Раздел", steps: [] });
    sections[destination]!.steps.push({
      kind: target.kind,
      id: target.id,
    });
    render();
    if (picker.open) picker.close();
  }
  function renderChoices() {
    const query = search.value.trim().toLocaleLowerCase("ru");
    choices.replaceChildren();
    for (const target of targets.filter(
      (t) =>
        (!sought || t.kind === sought) &&
        t.title.toLocaleLowerCase("ru").includes(query),
    )) {
      const place = element("span", "pl small", icon(look(target).icon));
      const name = element("span", "rtt", target.title);
      name.style.fontSize = "14.5px";
      const row = element(
        "button",
        "row",
        place,
        element("span", "rt", name, element("span", "rts", look(target).note)),
        element("span", "ib plus", icon("plus")),
      ) as HTMLButtonElement;
      row.type = "button";
      row.onclick = () => add(target);
      choices.append(row);
    }
    if (!choices.childElementCount)
      choices.append(element("p", "fine", "Публикации не найдены."));
  }
  search.oninput = renderChoices;
  const filters = [
    ...form.querySelectorAll<HTMLButtonElement>("[data-target-kind]"),
  ];
  for (const filter of filters)
    filter.onclick = () => {
      sought = filter.dataset.targetKind ?? "";
      for (const other of filters) {
        other.classList.toggle("on", other === filter);
        other.setAttribute("aria-pressed", String(other === filter));
      }
      renderChoices();
    };
  function stepRow(section: Section, i: number, j: number) {
    const step = section.steps[j]!;
    const target = find(step);
    const label = target?.title ?? "Недоступная публикация";
    const name = element("span", "rtt", label);
    name.style.fontSize = "14.5px";
    const place = element("span", "pl small", icon(look(step).icon));
    const text = element("span", "rt", name);
    if (!collection)
      text.append(
        element(
          "span",
          "rts",
          step.kind === "collection" ? "Подборка" : look(step).note,
        ),
      );
    const row = element("div", "erow");
    const parts = [place, text, drop(section.steps, j, label)];
    if (!collection) {
      row.append(movable(row, section.steps, j, label, "s" + i), ...parts);
      return row;
    }
    row.style.border = "0";
    const card = element("div", "card step", row);
    row.append(
      movable(card, section.steps, j, label, "s" + i),
      element("span", "mnum", String(j + 1)),
      ...parts,
    );
    const note = document.createElement("textarea");
    note.rows = 1;
    note.maxLength = 300;
    note.value = step.note ?? "";
    note.placeholder = "Твой комментарий";
    note.setAttribute("aria-label", `Комментарий к «${label}»`);
    note.oninput = () => {
      const text = note.value.trim();
      if (text) step.note = text;
      else delete step.note;
    };
    // Without content sizing the height follows the text by hand.
    const fit = () => {
      if (CSS.supports("field-sizing", "content")) return;
      note.style.height = "auto";
      note.style.height = note.scrollHeight + "px";
    };
    note.addEventListener("input", fit);
    note.addEventListener("keydown", (event) => {
      if (event.key === "Enter") event.preventDefault();
    });
    queueMicrotask(fit);
    card.append(element("label", "inp grow", note));
    return card;
  }
  function render() {
    list.replaceChildren();
    if (!sections[destination]) destination = Math.max(0, sections.length - 1);
    if (count)
      count.textContent = String(
        sections.reduce((n, s) => n + s.steps.length, 0),
      );
    renderChoices();
    // A single list of a collection needs no section around it.
    const flat = collection && sections.length < 2;
    sections.forEach((s, i) => {
      const rows = s.steps.map((_, j) => stepRow(s, i, j));
      if (flat) {
        list.append(...rows);
        return;
      }
      const card = element("fieldset", collection ? "part" : "card part");
      const name = document.createElement("input");
      name.className = "rtt bare";
      name.setAttribute("aria-label", "Название раздела");
      name.value = s.title;
      name.maxLength = 200;
      name.required = true;
      name.oninput = () => {
        s.title = name.value;
      };
      const legend = element("legend", "sr", "Раздел " + (i + 1));
      const head = element("div", "erow");
      head.style.border = "0";
      head.append(
        movable(card, sections, i, s.title, "section"),
        element("span", "mnum", String(i + 1)),
        element("span", "rt", name),
        button("Переименовать раздел", "edit", () => name.focus()),
      );
      card.addEventListener("focusin", () => aim(i));
      card.append(legend, head, ...rows);
      const more = element(
        "button",
        "addb",
        icon("add"),
        collection ? "Материал или урок" : "Ссылка",
      ) as HTMLButtonElement;
      more.type = "button";
      more.style.margin = "8px 0 4px";
      more.onclick = () => choose(i);
      card.append(more);
      list.append(card);
    });
  }
  form.querySelector<HTMLButtonElement>("[data-add-section]")!.onclick = () => {
    sections.push({ title: "Новый раздел", steps: [] });
    render();
    list
      .querySelector<HTMLInputElement>("fieldset:last-of-type .bare")
      ?.select();
  };
  const addStep = form.querySelector<HTMLButtonElement>("[data-add-step]");
  if (addStep) addStep.onclick = () => choose(destination);
  const preview = form.querySelector<HTMLElement>("[data-guide-preview]")!;
  const eye = document.querySelector<HTMLButtonElement>("[data-preview]")!;
  eye.onclick = () => {
    preview.hidden = !preview.hidden;
    eye.setAttribute("aria-expanded", String(!preview.hidden));
    preview.replaceChildren();
    if (preview.hidden) return;
    preview.append(element("h2", "h2", title.value));
    for (const section of sections) {
      preview.append(element("h3", "flab", section.title));
      const steps = element("ol", "gsteps");
      for (const step of section.steps)
        steps.append(
          element(
            "li",
            "",
            find(step)?.title ?? "Недоступная публикация",
            ...(step.note ? [element("span", "rts", step.note)] : []),
          ),
        );
      preview.append(steps);
    }
    preview.scrollIntoView({ block: "nearest" });
  };
  render();
  submit(form, async (e) => {
    const id = form.dataset.id;
    const saved = await send({
      action: "save",
      id,
      version: Number(form.dataset.version),
      draft: { title: title.value, sections },
    });
    form.dataset.version = String(saved.version);
    if (e.submitter?.getAttribute("name") === "publish") {
      const published = await send({
        action: "publish",
        id,
        version: saved.version,
      });
      location.href = published.scope
        ? `/courses/${published.scope}/navigation`
        : published.kind === "collection"
          ? "/club/collections/" + id
          : "/club/navigation";
    } else status.textContent = "Черновик сохранён.";
  });
}
if (editor) edit(editor);
