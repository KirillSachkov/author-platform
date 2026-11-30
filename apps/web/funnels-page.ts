import type { IncomingMessage, ServerResponse } from "node:http";
import { funnelPath } from "../../packages/contracts/funnels.js";
import { readAuthorAccess, readPostBody } from "./auth-proxy.js";

const path = "/author/funnels";

export function isFunnelRoute(request: IncomingMessage) {
  return request.url === path || request.url === funnelPath;
}

export async function serveFunnels(
  request: IncomingMessage,
  response: ServerResponse,
) {
  if (request.url === funnelPath && request.method === "POST") {
    const body = await readPostBody(request, response, 512 * 1024);
    if (body === undefined) {
      request.resume();
      return;
    }
    const reply = await fetch(new URL(funnelPath, process.env.API_URL), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: request.headers.cookie ?? "",
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
    response
      .writeHead(reply.status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      })
      .end(Buffer.from(await reply.arrayBuffer()));
    return;
  }
  if (request.method !== "GET" || request.url !== path) {
    response.writeHead(404).end();
    return;
  }
  const access = await readAuthorAccess(request.headers.cookie);
  response
    .writeHead(access, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    })
    .end(page(access));
}

function page(access: number) {
  const denied =
    access === 401
      ? "<p>Войди в <a href='/account'>кабинет</a> с почтой автора.</p>"
      : access === 403
        ? "<p>Цепочки доступны автору.</p>"
        : "<p>Кабинет временно недоступен.</p>";
  return `<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Цепочки бота</title>
<style>
:root{font:16px/1.45 system-ui;color:#182d26;background:#f6f8f3}
body{max-width:53rem;margin:auto;padding:1rem clamp(1rem,5vw,3rem) 3rem}
h1{font:clamp(2rem,8vw,3.5rem)/1.05 Georgia,serif;margin:1.3rem 0}
h2{margin-top:0}a{color:#155a44}section{margin-top:1rem;padding:clamp(1rem,4vw,1.6rem);background:#fff;border:1px solid #d6e0d8;border-radius:1rem}
label{display:block;font-weight:600;margin:.75rem 0}input,textarea,select,button{font:inherit;box-sizing:border-box;min-height:44px;border:1px solid #8a9d93;border-radius:.5rem;padding:.55rem .75rem}
input,textarea,select{display:block;width:100%;margin-top:.25rem;color:inherit;background:#fff}
textarea{min-height:6rem;resize:vertical}button{cursor:pointer;background:#e4efe7;color:#143b2e;font-weight:600}
button[type=submit]{background:#155a44;color:#fff;border-color:#155a44}button:disabled{opacity:.55;cursor:default}
.actions{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:1rem}fieldset{min-width:0;border:1px solid #d6e0d8;border-radius:.5rem;margin:1rem 0;padding:.7rem}
summary{cursor:pointer;min-height:44px}p,output,li{overflow-wrap:anywhere}output{display:block;min-height:1.6em;white-space:pre-wrap}
small{display:block;font-weight:400}ul:empty{display:none}
</style>
<main><nav><a href="/author">Кабинет автора</a></nav><h1>Цепочки бота</h1>
${
  access === 200
    ? `
<p id="notice" role="status" aria-live="polite"></p>
<section><h2>Черновик</h2>
<label>Сохранённые цепочки<select id="drafts"><option value="">Новая цепочка</option></select></label>
<form id="draft">
<label>Код цепочки<input name="slug" required pattern="[a-z0-9_\\-]{1,29}"></label>
<label>Название<input name="title" required maxlength="100"></label>
<label>Опубликованный материал<select name="publicationId"><option value="">Текстовый файл</option></select></label><label>Доступ на сколько дней<small>Оставь пустым для бессрочной выдачи</small><input type="number" name="days" min="1" max="3650"></label><label><input type="checkbox" name="renewable">Разрешить повторную выдачу после окончания срока</label>
<label>Название бесплатного материала<input name="materialTitle" maxlength="100"></label>
<label>Текст бесплатного материала<textarea name="materialContent" maxlength="20000"></textarea></label>
<label>Первый шаг<input name="first" required maxlength="32"></label>
<div id="steps"></div>
<button type="button" id="add-step">Добавить шаг</button>
<div class="actions"><button type="submit">Сохранить черновик</button><button type="button" id="preview">Проверить сохранённый</button><button type="button" id="test-run">Пройти в моём Telegram</button><button type="button" id="publish">Опубликовать сохранённый</button></div>
<output id="draft-result" aria-live="polite"></output>
</form></section>
<section><h2>Опубликованные версии</h2><ul id="versions"></ul>
<form id="entry"><label>Версия<select required name="versionId"></select></label>
<label>Метка источника<input name="source" required pattern="[a-z0-9_\\-]{1,29}"></label>
<button type="submit">Создать ссылку</button><output id="entry-result" aria-live="polite"></output></form><ul id="sources"></ul></section>
<section><h2>Адресная рассылка</h2><form id="broadcast">
<label>Telegram ID получателей<small>До 100 контактов бота, через запятую.</small><input name="recipients" required></label>
<label>Сообщение<textarea name="text" required maxlength="3500"></textarea></label>
<button type="submit">Запустить рассылку</button><output id="broadcast-result" aria-live="polite"></output></form></section>
<section><h2>Статус отправки</h2><form id="operation"><label>Код операции<input name="operationId" required></label>
<button type="submit">Проверить статус</button><output id="operation-result" aria-live="polite"></output></form></section>
<template id="step"><fieldset><legend>Шаг</legend>
<label>Код шага<input data-field="id" required maxlength="32"></label>
<label>Сообщение<textarea data-field="text" required maxlength="3500"></textarea></label>
<label>Задержка, секунд<input data-field="delaySeconds" type="number" min="0" max="2592000" value="0" required></label>
<label>Код предложения<small>Укажи UUID, чтобы добавить кнопку к предложению. Купившие его не получат это сообщение.</small><input data-field="offerId" maxlength="36"></label>
<label>Следующий шаг<input data-field="next" maxlength="32"></label>
<div data-choices></div>
<div class="actions"><button type="button" data-add-choice>Добавить ветвь</button><button type="button" data-remove>Удалить шаг</button></div>
</fieldset></template>
<template id="choice"><fieldset><legend>Ветвь</legend>
<label>Подпись кнопки<input data-choice="label" required maxlength="60"></label>
<label>Код шага после выбора<input data-choice="next" required maxlength="32"></label>
<button type="button" data-remove-choice>Удалить ветвь</button>
</fieldset></template>
<script type="module" src="/funnels.js"></script>`
    : denied
}</main></html>`;
}
