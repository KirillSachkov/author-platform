import {
  authorContext,
  installationId,
} from "../../packages/contracts/delegation.js";
import {
  profileChange,
  profilesPath,
  profilesView,
  permissionLabels,
  type Installation,
} from "../../packages/contracts/author-connections.js";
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
type ProfileChange = z.infer<typeof profileChange>;
const form = element("remote-register") as HTMLFormElement;
const profileStatus = element("profile-status");
const environments = { local: "Локальный", test: "Тестовый", live: "Рабочий" };
const readDate = (date: string) =>
  new Date(date).toLocaleString("ru-RU", {
    dateStyle: "short",
    timeStyle: "medium",
  });
let selected: ({ accountId: string } & Installation) | undefined;

function row(text: string) {
  const item = document.createElement("p");
  item.className = "rts";
  item.textContent = text;
  return item;
}

function clearProfiles() {
  selected = undefined;
  profileStatus.textContent = "";
  element("remote").hidden = true;
  element("client-activity").hidden = true;
  element("remote-list").replaceChildren();
  element("operation-list").replaceChildren();
  form.reset();
}
function renderProfiles(data: z.infer<typeof profilesView>) {
  const { accountId, endpoint, profiles, history } = data;
  const list = element("remote-list");
  if (endpoint) {
    const current = { ...endpoint, accountId };
    selected = current;
    const label =
      endpoint.environment === "test"
        ? "Тестовая установка"
        : "Рабочая установка";
    element("connection-title").textContent = label;
    const origin = /^https:\/\/[a-z0-9.\[\]:-]+$/.test(location.origin)
      ? location.origin
      : "https://адрес-установки";
    element("remote-command").textContent =
      `./author-mcp setup-remote ${endpoint.environment} '${origin}' ${endpoint.installation}`;
    element("serve-remote").textContent =
      "./author-mcp serve " + endpoint.environment;
    element("remote").hidden = false;
    if (!profiles.length) list.append(row("Подключений пока нет."));
    for (const entry of profiles) {
      const card = document.createElement("article");
      card.className = "card adm-stack";
      const revoke = document.createElement("button");
      revoke.type = "button";
      revoke.className = "btn line";
      revoke.textContent = "Отозвать доступ";
      revoke.addEventListener("click", () => {
        refresh({
          ...current,
          action: "revoke",
          connectionId: entry.connectionId,
        }).catch(unavailable);
      });
      card.append(
        row("Подключён " + readDate(entry.created)),
        row(entry.connectionId),
        row(entry.grants.map((p) => permissionLabels[p]).join(" · ")),
        revoke,
      );
      list.append(card);
    }
  }
  element("client-activity").hidden = !history.length;
  const log = element("operation-list");
  for (const item of history) {
    const state =
      item.status === 102
        ? "Нет результата"
        : item.status === 200
          ? "Выполнено"
          : "Отказ " + item.status;
    log.append(
      row(
        `${readDate(item.date)} · ${environments[item.environment]} · ${item.connectionId.slice(0, 8)} · ${item.tool}.${item.action} · ${state}`,
      ),
    );
  }
}
form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!selected || busy) return;
  const input = profileChange.safeParse({
    ...selected,
    action: "register",
    fingerprint: (element("remote-fingerprint") as HTMLInputElement).value,
    grants: new FormData(form).getAll("grant"),
  });
  if (!input.success) {
    profileStatus.textContent =
      "Выбери хотя бы одно действие и проверь отпечаток.";
    return;
  }
  refresh(input.data).catch(unavailable);
});
async function refresh(action?: "connect" | "revoke" | ProfileChange) {
  if (busy) return;
  busy = true;
  for (const button of document.querySelectorAll("button"))
    button.disabled = true;
  clearProfiles();
  element("context").hidden = true;
  element("signin").hidden = true;
  status.textContent = "Проверяем подключение…";
  try {
    let conflict = false;
    if (typeof action === "object") {
      const result = await fetch(profilesPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      if (result.status === 409)
        profileStatus.textContent =
          "Подключение изменилось или отпечаток уже использован. Сверь список клиентов.";
      else if (result.ok)
        profileStatus.textContent =
          action.action === "register"
            ? "Клиент подключён."
            : "Доступ клиента отозван.";
      else if (result.status !== 401 && result.status !== 403)
        throw new Error();
    } else if (action) {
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
    const context = authorContext.parse(await response.json());
    const profiles = await fetch(profilesPath);
    if (!profiles.ok) throw new Error();
    const data = profilesView.parse(await profiles.json());
    if (data.accountId !== context.accountId) throw new Error();
    renderProfiles(data);
    const local = installationId.safeParse(context.installation).success;
    element("command").textContent =
      "./author-mcp setup " + context.installation;
    element("account").textContent = context.accountId;
    element("context").hidden = false;
    element("active").hidden = !local || !context.connected;
    element("register").hidden = !local || context.connected;
    fingerprint.value = "";
    status.textContent = !local
      ? ""
      : conflict
        ? "Этот отпечаток уже используется или подключена другая среда."
        : context.connected
          ? "Локальный клиент подключён."
          : "Локальный клиент не подключён.";
  } catch {
    clearProfiles();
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
