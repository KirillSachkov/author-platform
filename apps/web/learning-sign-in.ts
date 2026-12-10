import { learningDestination } from "./entry-route.js";

// The fragment belongs to the reader's URL and is not sent to the server.
function updateReturn() {
  const link = document.querySelector<HTMLAnchorElement>(
    "[data-learning-sign-in]",
  );
  if (!link) return;
  const account = new URL(link.href);
  const route = account.searchParams.get("returnTo")?.split("#")[0];
  if (!route) return;
  account.searchParams.set(
    "returnTo",
    learningDestination(route + location.hash) ?? route,
  );
  link.href = account.href;
}
updateReturn();
window.addEventListener("hashchange", updateReturn);
document.addEventListener("cabinet:visit", updateReturn);
