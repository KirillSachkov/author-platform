import { messageField } from "./message-field.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { funnelBodyBytes } from "../../packages/contracts/communications.js";
import { funnelMediaId, funnelPath } from "../../packages/contracts/funnels.js";
import {
  adminHead,
  adminShell,
  adminTitle,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
import { readAuthorAccess, readPostBody } from "./auth-proxy.js";
import { workIcon } from "./graphics.js";

const path = "/author/funnels";

export function isFunnelRoute(request: IncomingMessage) {
  return (
    request.url === path ||
    request.url === funnelPath ||
    !!funnelMediaId(request.url)
  );
}

export async function serveFunnels(
  request: IncomingMessage,
  response: ServerResponse,
) {
  if (request.method === "GET" && request.url && funnelMediaId(request.url)) {
    const reply = await fetch(new URL(request.url, process.env.API_URL), {
      headers: { Cookie: request.headers.cookie ?? "" },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    for (const key of [
      "content-type",
      "content-disposition",
      "cache-control",
      "x-content-type-options",
      "content-security-policy",
    ]) {
      const value = reply.headers.get(key);
      if (value) response.setHeader(key, value);
    }
    response
      .writeHead(reply.status)
      .end(Buffer.from(await reply.arrayBuffer()));
    return;
  }
  if (request.url === funnelPath && request.method === "POST") {
    const body = await readPostBody(request, response, funnelBodyBytes);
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
  if (access === 200) sendAdmin(response, 200, page, "media");
  else sendClosed(response, access, "Цепочки доступны автору.");
}

const field = (label: string, control: string, hint = "") =>
  `<label class="field"><span class="flab">${label}</span>${control}${hint ? `<small class="fine">${hint}</small>` : ""}</label>`;
const card = (title: string, body: string) =>
  `<section>${adminTitle(title)}<div class="card adm-stack">${body}</div></section>`;
const page = adminShell({
  title: "Цепочки бота",
  active: "settings",
  narrow: true,
  scripts: ["/funnels.js"],
  body: `<a class="link adm-back" href="/author/settings">${workIcon("back", 18)}Настройки</a>${adminHead("Цепочки бота")}
<a class="link" href="/author/workshop">Открытый практикум</a>
<p class="fine adm-note" id="notice" role="status" aria-live="polite"></p>
${card(
  "Черновик",
  `${field("Сохранённые цепочки", '<select class="inp" id="drafts"><option value="">Новая цепочка</option></select>')}
<form class="adm-form" id="draft">
${field("Код цепочки", '<input class="inp" name="slug" required pattern="[a-z0-9_\\-]{1,29}">')}
${field("Название", '<input class="inp" name="title" required maxlength="100">')}
${field("Опубликованный материал", '<select class="inp" name="publicationId"><option value="">Текстовый файл</option></select>')}
${field("Следующие уроки мини-курса", '<textarea class="inp" name="following"></textarea>', "Выбери первый материал выше. Укажи до девяти других UUID в порядке выдачи через запятую.")}
${field("Доступ на сколько дней", '<input class="inp" type="number" name="days" min="1" max="3650">', "Оставь пустым для бессрочной выдачи")}
<label class="adm-check"><input type="checkbox" name="renewable">Разрешить повторную выдачу после окончания срока</label>
${field("Название бесплатного материала", '<input class="inp" name="materialTitle" maxlength="100">')}
${field("Текст бесплатного материала", '<textarea class="inp big" name="materialContent" maxlength="20000"></textarea>')}
${field("Первый шаг", '<input class="inp" name="first" required maxlength="32">')}
<div class="adm-form" id="steps"></div>
<button class="addb" type="button" id="add-step">${workIcon("plus", 18)}Добавить шаг</button>
<div class="adm-actions"><button class="btn sm acc" type="submit">Сохранить черновик</button><button class="btn sm sec" type="button" id="preview">Проверить сохранённый</button><button class="btn sm sec" type="button" id="test-run">Пройти в моём Telegram</button><button class="btn sm pri" type="button" id="publish">Опубликовать сохранённый</button></div>
<output class="fine" id="draft-result" aria-live="polite"></output>
</form>`,
)}
<section>${adminTitle("Опубликованные версии")}<ul class="rows adm-list" id="versions"></ul>
<form class="card adm-form adm-after" id="entry">${field("Версия", '<select class="inp" required name="versionId"></select>')}
${field("Метка источника", '<input class="inp" name="source" required pattern="[a-z0-9_\\-]{1,29}">')}
<button class="btn pri" type="submit">Создать ссылку</button><output class="fine" id="entry-result" aria-live="polite"></output></form><ul class="rows adm-list adm-after" id="sources"></ul></section>
${card(
  "Рассылка",
  `<form class="adm-form" id="broadcast">
<label class="adm-check"><input type="checkbox" name="all">Всем подписчикам бота</label>
${field("Исключить купивших предложение", '<input class="inp" name="offerId" maxlength="36">', "Укажи UUID предложения, если это напоминание о покупке.")}
${field("Telegram ID получателей", '<input class="inp" name="recipients" required>', "До 100 контактов бота, через запятую.")}
${field("Сообщение", '<textarea class="inp big" name="text" required maxlength="3500"></textarea>')}
<button class="btn pri" type="submit">Запустить рассылку</button><output class="fine" id="broadcast-result" aria-live="polite"></output></form>`,
)}
${card(
  "Статус отправки",
  `<form class="adm-form" id="operation">${field("Код операции", '<input class="inp" name="operationId" required>')}
<button class="btn sec" type="submit">Проверить статус</button><output class="fine" id="operation-result" aria-live="polite"></output></form>`,
)}
<template id="step"><fieldset class="adm-set"><legend class="flab">Шаг</legend>
${field("Код шага", '<input class="inp" data-field="id" required maxlength="32">')}
${messageField}
${field("Задержка, секунд", '<input class="inp" data-field="delaySeconds" type="number" min="0" max="2592000" value="0" required>')}
${field("Код предложения", '<input class="inp" data-field="offerId" maxlength="36">', "Укажи UUID, чтобы добавить кнопку к предложению. Купившие его не получат это сообщение.")}
${field("Следующий шаг", '<input class="inp" data-field="next" maxlength="32">')}
<details><summary>Автоматический переход по условию</summary>
<p class="fine">Оставь «Следующий шаг» пустым и не добавляй кнопок. Бот проверит условие после этого сообщения.</p>
${field("Условие", '<select class="inp" data-field="kind"><option value="">Не проверять</option><option value="entered">Вход по метке</option><option value="lessonOpened">Открыт урок</option><option value="offerOpened">Открыто предложение</option><option value="access">Есть доступ</option><option value="purchased">Куплено предложение</option></select>')}
${field("Что проверить", '<input class="inp" data-field="target" maxlength="36">', "Метка входа, UUID урока, предложения или курса. Для доступа в клуб введи club.")}
${field("Шаг при выполнении", '<input class="inp" data-field="yes" maxlength="32">')}
${field("Шаг в остальных случаях", '<input class="inp" data-field="no" maxlength="32">')}
</details>
<div class="adm-form" data-choices></div>
<div class="adm-actions"><button class="btn sm sec" type="button" data-add-choice>Добавить ветвь</button><button class="btn sm line" type="button" data-remove>Удалить шаг</button></div>
</fieldset></template>
<template id="choice"><fieldset class="adm-set"><legend class="flab">Ветвь</legend>
${field("Подпись кнопки", '<input class="inp" data-choice="label" required maxlength="60">')}
${field("Код шага после выбора", '<input class="inp" data-choice="next" required maxlength="32">')}
<button class="btn sm line" type="button" data-remove-choice>Удалить ветвь</button>
</fieldset></template>`,
});
