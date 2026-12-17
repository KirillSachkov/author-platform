import type { IncomingMessage, ServerResponse } from "node:http";
import {
  contextPath,
  connectPath,
  revokePath,
} from "../../packages/contracts/delegation.js";
import { adminHead, adminShell, sendAdmin, sendClosed } from "./admin-shell.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { workIcon } from "./graphics.js";
import { permissionLabels } from "../../packages/contracts/author-connections.js";
import { escapeHtml } from "./html.js";

export const delegationPage = adminShell({
  title: "Агентские клиенты",
  active: "settings",
  narrow: true,
  scripts: ["/delegation.js"],
  body: `<a class="link adm-back" href="/author/settings">${workIcon("back", 18)}Настройки</a>${adminHead("Агентские клиенты")}
<p class="fine adm-note" id="status" role="status">Загружаем…</p>
<section class="card adm-stack" id="context" data-route="${contextPath}" hidden><div class="field"><span class="flab">Кабинет автора</span><output class="mono" id="account"></output></div>
<form class="adm-form" id="register" method="post" action="${connectPath}" hidden><p class="rts">Для локального стенда выполни <code class="mono" id="command"></code> и введи полученный отпечаток.</p>
<label class="field" for="fingerprint"><span class="flab">Отпечаток подключения</span><input class="inp" id="fingerprint" required pattern="[0-9a-f]{64}" maxlength="64" autocomplete="off" spellcheck="false"></label>
<button class="btn acc">Подключить среду</button></form>
<div class="adm-form" id="active" hidden><p class="rts">В каждом клиенте выбери транспорт stdio и укажи полный путь к команде <code class="mono">author-mcp</code> из этой рабочей копии.</p>
<button class="btn line" id="revoke" data-route="${revokePath}" type="button">Отозвать локальный доступ</button></div></section>
<section class="adm-stack adm-after" id="remote" hidden>
<h2 class="h2" id="connection-title"></h2>
<p class="rts">Создай отдельный ключ для этого клиента. Проверь адрес установки и скопируй сюда полученный отпечаток. Секрет останется на твоём устройстве.</p>
<code id="remote-command" class="card mono rts"></code>
<form id="remote-register" class="card adm-form" autocomplete="off">
<label class="field"><span class="flab">Отпечаток клиента</span><input class="inp" id="remote-fingerprint" required pattern="[0-9a-f]{64}" maxlength="64" spellcheck="false" autocomplete="off"></label>
<fieldset class="adm-stack"><legend class="rtt">Что разрешить клиенту</legend>
${Object.entries(permissionLabels)
  .map(
    ([name, label]) =>
      `<label class="adm-check"><input type="checkbox" name="grant" value="${name}">${escapeHtml(label)}</label>`,
  )
  .join("")}</fieldset>
<p class="rts">Для подготовки текста достаточно черновиков. Подтверждение отправки требует отдельного права.</p>
<button class="btn acc" id="add-remote">Разрешить выбранные действия</button></form>
<p class="rts">Для подключения по stdio запусти <code id="serve-remote" class="mono"></code> из той же рабочей копии.</p>
<h2 class="h2">Подключённые клиенты</h2><div class="adm-stack" id="remote-list"></div>
</section>
<output class="rts" id="profile-status" role="status"></output>
<details class="card adm-after" id="client-activity" hidden><summary class="rtt">Последние действия клиентов</summary>
<p class="rts">Последние 100 действий в этой установке. Данные учеников и текст запросов здесь не сохраняются.</p>
<div id="operation-list" class="adm-stack"></div></details>
<a class="btn pri adm-after" id="signin" href="/account" hidden>Войти в кабинет</a>
<button class="btn sec adm-after" id="refresh" type="button">Обновить состояние</button>`,
});

export async function serveDelegation(
  req: IncomingMessage,
  res: ServerResponse,
) {
  const access = await readAuthorAccess(req.headers.cookie);
  if (access === 401 || access === 403) sendClosed(res, access);
  else sendAdmin(res, 200, delegationPage);
}
