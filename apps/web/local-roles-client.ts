const toast = (text: string) => {
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
  // The open list covers the page, so it repeats the message.
  const note = document.querySelector(".local-states:popover-open > p");
  if (note) note.textContent = text;
};
export {};
let switching = false;
// The same page shows the chosen situation, unless it is closed to that person.
async function stay() {
  const page = await fetch(location.href).catch(() => undefined);
  if (page?.ok) location.reload();
  else location.replace("/");
}
document.addEventListener("click", (event) => {
  const button =
    event.target instanceof Element &&
    event.target.closest<HTMLElement>("[data-local-role]");
  if (switching || !button) return;
  const panel = button.closest<HTMLElement>("[data-role-path]");
  const path = panel?.dataset.rolePath;
  if (!panel || !path) return;
  switching = true;
  panel.setAttribute("aria-busy", "true");
  const role = button.dataset.localRole;
  function failed(message: string) {
    switching = false;
    panel?.removeAttribute("aria-busy");
    toast(message);
  }
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ role }),
    redirect: "error",
  })
    .then((response) => {
      if (response.ok) {
        // Keep the old page locked while the destination is loading.
        return role === "author" ? location.replace("/author") : stay();
      }
      failed(
        response.status === 409
          ? "Проверь назначение ролей на стенде"
          : "Не удалось сменить роль",
      );
    })
    .catch(() => failed("Не удалось сменить роль"));
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
