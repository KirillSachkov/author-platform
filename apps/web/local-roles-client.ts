const toast = (text: string) =>
  document.dispatchEvent(new CustomEvent("cabinet-toast", { detail: text }));
export {};
let switching = false;
document.addEventListener("click", (event) => {
  changeRole(event).catch(() => toast("Не удалось сменить роль"));
});
async function changeRole(event: MouseEvent) {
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
  try {
    const role = button.dataset.localRole;
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
      redirect: "error",
    });
    if (response.ok) {
      location.replace(role === "author" ? "/author" : "/");
      return;
    }
    toast(
      response.status === 409
        ? "Проверь назначение ролей на стенде"
        : "Не удалось сменить роль",
    );
  } finally {
    switching = false;
    panel.removeAttribute("aria-busy");
  }
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
