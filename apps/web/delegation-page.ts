import type { IncomingMessage, ServerResponse } from "node:http";
import {
  contextPath,
  connectPath,
  revokePath,
} from "../../packages/contracts/delegation.js";
import { adminHead, adminShell, sendAdmin, sendClosed } from "./admin-shell.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { workIcon } from "./graphics.js";

export const delegationPage = adminShell({
  title: "Агентские клиенты",
  active: "settings",
  narrow: true,
  scripts: ["/delegation.js"],
  body: `<a class="link adm-back" href="/author/settings">${workIcon("back", 18)}Настройки</a>${adminHead("Агентские клиенты")}
<p class="fine adm-note" id="status" role="status">Загружаем…</p>
<section class="card adm-stack" id="context" data-route="${contextPath}" hidden><div class="field"><span class="flab">Кабинет автора</span><output class="mono" id="account"></output></div>
<form class="adm-form" id="register" method="post" action="${connectPath}" hidden><p class="rts">В рабочей среде выполни <code class="mono" id="command"></code> и введи полученный отпечаток.</p>
<label class="field" for="fingerprint"><span class="flab">Отпечаток подключения</span><input class="inp" id="fingerprint" required pattern="[0-9a-f]{64}" maxlength="64" autocomplete="off" spellcheck="false"></label>
<button class="btn acc">Подключить среду</button></form>
<div class="adm-form" id="active" hidden><p class="rts">В каждом клиенте выбери транспорт stdio и укажи полный путь к команде <code class="mono">author-mcp</code> из этой рабочей копии.</p>
<button class="btn line" id="revoke" data-route="${revokePath}" type="button">Отозвать доступ клиентов</button></div></section>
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
