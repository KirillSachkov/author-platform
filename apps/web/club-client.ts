import { clubId } from "../../packages/contracts/club-id.js";
function command(path: string, body: unknown, button: HTMLButtonElement) {
  button.disabled = true;
  fetch("/api/v1/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
    .then((response) => {
      if (!response.ok) throw new Error();
      location.reload();
    })
    .catch(() => {
      const status = document.querySelector("[data-club-status]");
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
form?.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = new FormData(form);
  const months = Number(fields.get("months"));
  const title =
    months === 1
      ? "Клуб с ежемесячной оплатой"
      : "Клуб на " + months + " месяцев";
  const button = form.querySelector("button");
  if (button)
    command(
      "commerce/offers",
      {
        title,
        amount: Math.round(Number(fields.get("price")) * 100),
        parts: [
          {
            kind: "club",
            id: clubId,
            title: "Членство в клубе",
            days: null,
            months,
          },
        ],
      },
      button,
    );
});

const cancel = document.querySelector<HTMLButtonElement>("[data-stop-renewal]");
cancel?.addEventListener("click", () =>
  command(
    "commerce/subscription/cancel",
    { id: cancel.dataset.stopRenewal },
    cancel,
  ),
);
