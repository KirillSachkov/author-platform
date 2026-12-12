function command(path: string, body: unknown, button: HTMLButtonElement) {
  button.disabled = true;
  fetch("/api/v1/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
    .then((response) => {
      if (!response.ok) throw new Error();
      if (button.isConnected) location.reload();
    })
    .catch(() => {
      if (!button.isConnected) return;
      const status =
        button.form?.querySelector("[data-club-status]") ??
        button.closest("section")?.querySelector("[data-sale-status]") ??
        document.querySelector("[data-club-status]");
      if (status)
        status.textContent = "Не удалось сохранить изменение. Повтори попытку.";
      button.disabled = false;
    });
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-club-action]",
)) {
  button.addEventListener("click", () =>
    command(
      "courses/club",
      {
        action: button.dataset.clubAction,
        kind: button.dataset.kind,
        id: button.dataset.id,
      },
      button,
    ),
  );
}
const form = document.querySelector<HTMLFormElement>("[data-club-tariff]");
let requestId = crypto.randomUUID();
form?.addEventListener("input", () => {
  requestId = crypto.randomUUID();
  const fields = new FormData(form);
  form.querySelector<HTMLElement>("[data-auto]")!.hidden =
    fields.get("recurring") !== "auto";
  const several =
    fields.get("recurring") === "auto" && fields.get("duration") === "several";
  form.querySelector<HTMLElement>("[data-periods]")!.hidden = !several;
  form.querySelector<HTMLInputElement>('[name="periods"]')!.required = several;
});
form?.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = new FormData(form);
  const recurring = fields.get("recurring") === "auto";
  const price = Math.round(Number(fields.get("price")) * 100);
  const reduced = Math.round(Number(fields.get("discountPrice")) * 100);
  if (reduced >= price) {
    form.querySelector("[data-club-status]")!.textContent =
      "Цена со скидкой должна быть ниже обычной.";
    return;
  }
  const duration = recurring ? fields.get("duration") : "first";
  const periods =
    duration === "continuous"
      ? null
      : duration === "first"
        ? 1
        : Number(fields.get("periods"));
  command(
    "commerce/tariffs",
    {
      id: requestId,
      months: Number(fields.get("months")),
      recurring,
      amount: reduced || price,
      ...(reduced ? { discount: { regularAmount: price, periods } } : {}),
      notify: recurring && fields.has("notify"),
    },
    form.querySelector("button")!,
  );
});
document.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("[data-stop-renewal]")
      : null;
  if (button && !button.disabled)
    command(
      "commerce/subscription/cancel",
      { id: button.dataset.stopRenewal },
      button,
    );
});
const bulk = document.querySelector<HTMLButtonElement>(
  "[data-include-selected]",
);
bulk?.addEventListener("click", () => {
  const items = Array.from(
    document.querySelectorAll<HTMLInputElement>("[data-include-kind]:checked"),
    (el) => ({ kind: el.dataset.includeKind, id: el.value }),
  );
  if (items.length)
    command("courses/club/guides", { action: "include", items }, bulk);
  else {
    const status = document.querySelector("[data-club-status]");
    if (status) status.textContent = "Выбери курсы и материалы для добавления.";
  }
});

const categoryForm = document.querySelector<HTMLFormElement>("[data-category]");
categoryForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const ids = Array.from(
    document.querySelectorAll<HTMLInputElement>(
      '[data-include-kind="material"]:checked',
    ),
    (e) => e.value,
  );
  if (ids.length)
    command(
      "courses/club/guides",
      {
        action: "categorize",
        ids,
        category:
          categoryForm
            .querySelector<HTMLInputElement>('[name="category"]')!
            .value.trim() || null,
      },
      categoryForm.querySelector("button")!,
    );
  else {
    const status = document.querySelector("[data-club-status]");
    if (status) status.textContent = "Выбери материалы для категории.";
  }
});

const proposal = document.querySelector<HTMLButtonElement>(
  "[data-accept-tariff]",
);
proposal?.addEventListener("click", () =>
  command(
    "commerce/subscription/accept",
    {
      id: proposal.dataset.parent,
      offer: proposal.dataset.acceptTariff,
      due: proposal.dataset.due,
    },
    proposal,
  ),
);
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-course-sale],[data-member-sale]",
)) {
  button.addEventListener("click", () => {
    const { courseSale, memberSale, enable } = button.dataset;
    command(
      "commerce/course-sales",
      courseSale
        ? { course: courseSale, selling: enable === "true" }
        : { offer: memberSale, members: enable === "true" },
      button,
    );
  });
}
