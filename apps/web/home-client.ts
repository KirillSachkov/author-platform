export {};

// Another tab can sign out or change the club role while this page is hidden.
async function refreshRole() {
  const page = document.querySelector<HTMLElement>("[data-home-role]");
  if (!page || document.hidden) return;
  const response = await fetch("/", {
    headers: { "X-Home-Role": "1" },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return;
  const role = await response.text();
  if (page.isConnected && role !== page.dataset.homeRole) location.reload();
}
function updateRole() {
  refreshRole().catch(() => {
    // A temporary connection failure does not establish a role change.
  });
}
document.addEventListener("visibilitychange", updateRole);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) updateRole();
});
