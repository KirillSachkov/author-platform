import {
  contextPath,
  connectPath,
  revokePath,
} from "../../packages/contracts/delegation.js";
export const delegationPage = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Агентские клиенты · Раздел автора</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#202c28;background:#f7f8f4;font:1rem/1.5 system-ui,sans-serif}
main{max-width:34rem;margin:auto;padding:1rem}section{background:white;padding:1.25rem;border:1px solid #d9dfd5;border-radius:1rem}
h1{font:normal 2.2rem/1.15 Georgia,serif}label,input{display:block}input,button{font:inherit;padding:.65rem;min-height:44px}
input{width:100%;margin:.5rem 0}a{color:#23583f}code,output{overflow-wrap:anywhere}button{cursor:pointer}
</style><script type="module" src="/delegation.js"></script></head><body><main>
<nav><a href="/author">Раздел автора</a></nav><h1>Агентские клиенты</h1>
<p id="status" role="status">Загружаем…</p>
<section id="context" data-route="${contextPath}" hidden><p>Кабинет автора<br><output id="account"></output></p>
<form id="register" method="post" action="${connectPath}" hidden><p>В рабочей среде выполни <code id="command"></code> и введи полученный отпечаток.</p>
<label for="fingerprint">Отпечаток подключения</label><input id="fingerprint" required pattern="[0-9a-f]{64}" maxlength="64" autocomplete="off" spellcheck="false">
<button>Подключить среду</button></form>
<div id="active" hidden><p>В каждом клиенте выбери транспорт stdio и укажи полный путь к команде <code>author-mcp</code> из этой рабочей копии.</p>
<button id="revoke" data-route="${revokePath}" type="button">Отозвать доступ клиентов</button></div></section>
<a id="signin" href="/account" hidden>Войти в кабинет</a>
<button id="refresh" type="button">Обновить состояние</button>
</main></body></html>`;
