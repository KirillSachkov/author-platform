// The same forms are used in the club, on old links and in unpaid orders.
export function bindWaitlist() {
  for (const form of document.querySelectorAll<HTMLFormElement>(
    "form[data-club-waitlist]",
  )) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const button = form.querySelector("button")!;
      const status = form.querySelector('[role="status"]')!;
      if (button.disabled) return;
      button.disabled = true;
      const action = form.dataset.clubWaitlist;
      const body =
        action === "join"
          ? {
              action,
              revision: Number(form.dataset.revision),
              notices: Number(form.dataset.notices),
            }
          : { action };
      fetch("/api/v1/commerce/club-waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
        .then((reply) => {
          if (reply.status === 409 || reply.status === 401 || reply.ok)
            location.reload();
          else throw new Error();
        })
        .catch(() => {
          status.textContent = "Не удалось обновить запись. Повтори попытку.";
          button.disabled = false;
        });
    });
  }
}
