import type { authorContext } from "../../packages/contracts/delegation.js";
import type { z } from "zod";

function element(id: string) {
  return document.getElementById(id) as HTMLElement;
}
function route(id: string) {
  const value = element(id).dataset.route;
  if (!value) throw new Error("Missing API route");
  return value;
}
const fingerprint = element("fingerprint") as HTMLInputElement;
const status = element("status");

let busy = false;
function unavailable() {
  status.textContent = "Не удалось проверить подключение. Обнови состояние.";
}
async function refresh(action?: "connect" | "revoke") {
  if (busy) return;
  busy = true;
  for (const button of document.querySelectorAll("button"))
    button.disabled = true;
  element("context").hidden = true;
  element("signin").hidden = true;
  status.textContent = "Проверяем подключение…";
  try {
    let conflict = false;
    if (action) {
      const response = await fetch(
        action === "connect"
          ? (element("register") as HTMLFormElement).action
          : route("revoke"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            action === "connect" ? { fingerprint: fingerprint.value } : {},
          ),
        },
      );
      conflict = response.status === 409;
      if (
        response.status !== 401 &&
        response.status !== 403 &&
        !response.ok &&
        !conflict
      )
        throw new Error();
    }
    const response = await fetch(route("context"));
    if (response.status === 401 || response.status === 403) {
      element("signin").hidden = response.status !== 401;
      status.textContent =
        response.status === 401
          ? "Войди в кабинет автора."
          : "Доступ закрыт. Нужны права автора.";
      return;
    }
    if (!response.ok) throw new Error();
    const context = (await response.json()) as z.infer<typeof authorContext>;
    element("command").textContent =
      "./author-mcp setup " + context.installation;
    element("account").textContent = context.accountId;
    element("context").hidden = false;
    element("active").hidden = !context.connected;
    element("register").hidden = context.connected;
    fingerprint.value = "";
    status.textContent = conflict
      ? "Этот отпечаток уже используется или подключена другая среда."
      : context.connected
        ? "Рабочая среда подключена."
        : "Рабочая среда не подключена.";
  } catch {
    unavailable();
  } finally {
    busy = false;
    for (const button of document.querySelectorAll("button"))
      button.disabled = false;
  }
}
element("register").addEventListener("submit", (event) => {
  event.preventDefault();
  refresh("connect").catch(unavailable);
});
element("revoke").addEventListener("click", () => {
  refresh("revoke").catch(unavailable);
});
element("refresh").addEventListener("click", () => {
  refresh().catch(unavailable);
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) refresh().catch(unavailable);
});
await refresh();
