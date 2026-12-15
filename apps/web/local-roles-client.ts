const toast = (text: string) =>
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
export {};
let switching = false;
document.addEventListener("click", (event) => {
  const button = event.target;
  if (
    switching ||
    !(button instanceof HTMLButtonElement) ||
    !button.dataset.localRole
  )
    return;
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
        location.replace(role === "author" ? "/author" : "/");
        return;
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
