// The page of a reader without the site has one action, to leave.
document.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>("[data-sign-out]")
      : null;
  if (!button || button.disabled) return;
  button.disabled = true;
  void fetch("/api/v1/auth/sign-out", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  })
    .then((reply) => {
      if (!reply.ok && reply.status !== 401) throw new Error("Unavailable");
      location.replace("/");
    })
    .catch(() => {
      button.disabled = false;
      document.dispatchEvent(
        new CustomEvent("cabinet-toast", {
          detail: "Не удалось выйти. Попробуй ещё раз.",
        }),
      );
    });
});
export {};
