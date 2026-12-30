import { prepareAgreement, whenVisible } from "./club-agreement-client.js";
import { bindWaitlist } from "./enrollment-client.js";

bindWaitlist();

function command(path: string, body: unknown, button: HTMLButtonElement) {
  button.disabled = true;
  fetch("/api/v1/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
    .then((response) => {
      if (
        response.status === 409 &&
        ["commerce/club-enrollment", "commerce/club-sales"].includes(path)
      ) {
        button.form!.querySelector("[data-club-status]")!.textContent =
          "Настройки уже изменились. Обнови страницу и проверь режим.";
        button.disabled = false;
        return;
      }
      if (
        response.status === 409 &&
        (path === "commerce/subscription/accept" ||
          path === "commerce/subscription/resume")
      ) {
        button.form!.querySelector("[data-club-status]")!.textContent =
          "График или условия изменились. Обнови страницу и проверь предложение.";
        return;
      }
      if (!response.ok) throw new Error();
      if (!button.isConnected) return;
      if (button.dataset.done) location.assign(button.dataset.done);
      else location.reload();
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
const enrollment = document.querySelector<HTMLFormElement>(
  "form[data-enrollment]",
);
if (enrollment) {
  const schedule =
    enrollment.querySelector<HTMLInputElement>('[name="schedule"]')!;
  const interval = enrollment.querySelector<HTMLElement>("[data-window]")!;
  function sync() {
    interval.hidden = !schedule.checked;
    for (const input of interval.querySelectorAll("input"))
      input.required = schedule.checked;
  }
  schedule.addEventListener("change", sync);
  sync();
  enrollment.addEventListener("submit", (event) => {
    event.preventDefault();
    const fields = new FormData(enrollment);
    const instant = (name: string) => {
      const value = fields.get(name);
      return new Date(typeof value === "string" ? value + "Z" : NaN);
    };
    const start = instant("startsAt"),
      end = instant("endsAt");
    if (schedule.checked && !(start < end)) {
      enrollment.querySelector("[data-club-status]")!.textContent =
        "Конец периода должен быть позже начала.";
      return;
    }
    command(
      "commerce/club-enrollment",
      {
        revision: Number(enrollment.dataset.enrollment),
        mode: fields.get("mode"),
        window: schedule.checked
          ? {
              mode: fields.get("scheduledMode"),
              startsAt: start.toISOString(),
              endsAt: end.toISOString(),
            }
          : null,
      },
      enrollment.querySelector("button")!,
    );
  });
}

const salesForm = document.querySelector<HTMLFormElement>("[data-club-sales]");
salesForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = new FormData(salesForm);
  command(
    "commerce/club-sales",
    {
      revision: Number(salesForm.dataset.clubSales),
      month: fields.has("month"),
      quarter: fields.has("quarter"),
      halfYear: fields.has("halfYear"),
      year: fields.has("year"),
      lifetime: fields.has("lifetime"),
    },
    salesForm.querySelector("button")!,
  );
});

const form = document.querySelector<HTMLFormElement>("[data-club-tariff]");
let requestId = crypto.randomUUID();
function syncPaymentMode() {
  if (!form) return;
  requestId = crypto.randomUUID();
  const mode = form.querySelector<HTMLSelectElement>('[name="recurring"]')!;
  mode.disabled =
    form.querySelector<HTMLSelectElement>('[name="months"]')!.value ===
    "lifetime";
  if (mode.disabled) mode.value = "once";
  const fields = new FormData(form);
  const recurring =
    fields.get("recurring") === "auto" || fields.get("recurring") === "both";
  form.querySelector<HTMLElement>("[data-auto]")!.hidden = !recurring;
  form.querySelector<HTMLElement>("[data-both]")!.hidden =
    fields.get("recurring") !== "both";
  const several = recurring && fields.get("duration") === "several";
  form.querySelector<HTMLElement>("[data-periods]")!.hidden = !several;
  form.querySelector<HTMLInputElement>('[name="periods"]')!.required = several;
}
form?.addEventListener("input", syncPaymentMode);
form?.addEventListener("change", syncPaymentMode);
syncPaymentMode();
form?.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = new FormData(form);
  const both = fields.get("recurring") === "both";
  const recurring = both || fields.get("recurring") === "auto";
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
      months:
        fields.get("months") === "lifetime"
          ? null
          : Number(fields.get("months")),
      recurring,
      ...(both ? { withPrepayment: true } : {}),
      amount: reduced || price,
      ...(reduced ? { discount: { regularAmount: price, periods } } : {}),
      notify: recurring && fields.has("notify"),
    },
    form.querySelector("button")!,
  );
});
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "button[data-preview]",
))
  button.addEventListener("click", () => {
    location.assign(button.dataset.preview!);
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
if (proposal?.form) {
  const form = proposal.form;
  const documentProof = prepareAgreement(form);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (proposal.disabled || !documentProof) return;
    const fields = documentProof.fields();
    if (!fields) return;
    proposal.disabled = true;
    documentProof
      .displayError()
      .then((error) => {
        if (error) {
          form.querySelector("[data-club-status]")!.textContent = error;
          proposal.disabled = false;
          return;
        }
        command(
          "commerce/subscription/accept",
          {
            id: proposal.dataset.parent,
            offer: proposal.dataset.acceptTariff,
            due: proposal.dataset.due,
            ...fields,
          },
          proposal,
        );
      })
      .catch(() => {
        form.querySelector("[data-club-status]")!.textContent =
          "Ошибка связи. Обнови страницу и проверь график.";
        proposal.disabled = false;
      });
  });
}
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

const resumption = document.querySelector<HTMLFormElement>(
  "form[data-resumption]",
);
if (resumption) {
  const submit = resumption.querySelector<HTMLButtonElement>("button")!;
  const agreed = resumption.querySelector<HTMLInputElement>("input")!;
  agreed.checked = false;
  let presentation: string | undefined;
  resumption.addEventListener("submit", (event) => {
    event.preventDefault();
    if (presentation && agreed.checked && !submit.disabled)
      command(
        "commerce/subscription/resume",
        { presentation, agreed: true },
        submit,
      );
  });
  whenVisible(resumption.querySelector("small")!, () => {
    fetch("/api/v1/commerce/subscription/resume-terms", {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: resumption.dataset.resumption,
        digest: resumption.dataset.digest,
      }),
    })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const result: unknown = await response.json();
        if (
          !result ||
          typeof result !== "object" ||
          !("id" in result) ||
          typeof result.id !== "string"
        )
          throw new Error();
        presentation = result.id;
        submit.disabled = false;
      })
      .catch(() => {
        resumption.querySelector("[data-club-status]")!.textContent =
          "Не удалось подтвердить условия. Обнови страницу.";
      });
  });
}
