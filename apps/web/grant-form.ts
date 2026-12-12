import { escapeHtml as h } from "./html.js";
import type { SupportDetail } from "../../packages/contracts/support.js";
type Offers = NonNullable<SupportDetail["student"]>["offers"];
export function grantForm(
  account: string,
  offers: Offers | { basis: string; offer: string },
) {
  return `<form class="adm-form" data-grant="${h(account)}" method="post">
 ${
   !Array.isArray(offers)
     ? `<input type="hidden" name="basis" value="${h(offers.basis)}"><input type="hidden" name="offer" value="${offers.offer}">`
     : `
 <label class="field"><span class="flab">Продукт</span><select class="inp" style="max-width:100%;min-width:0;width:100%" name="offer">${offers.map((o) => `<option value="${o.id}">${h(o.title)} · ${h(o.summary)} · ${o.id}</option>`).join("")}</select></label>
 <label class="field"><span class="flab">Получатели · до 50 человек</span><select class="inp" name="mode">
 <option value="one">Этот ученик</option><option value="filter">По фильтрам</option><option value="list">По списку</option><option value="file">Из файла</option></select></label>
 <div data-mode="filter" hidden>
 <label class="field"><span class="flab">Часть почты или точный ID</span><input class="inp" name="query" maxlength="256"></label>
 <label class="field"><span class="flab">Подключение</span><select class="inp" name="contact"><option value="any">Любое</option><option value="email">Подтверждена почта</option><option value="telegram">Подключён Telegram</option></select></label></div>
 <div data-mode="list" hidden><label class="field"><span class="flab">Почта или ID · по одному в строке</span><textarea class="inp" name="list" rows="4"></textarea></label></div>
 <div data-mode="file" hidden><label class="field"><span class="flab">TXT или CSV · почта или ID по одному в строке, без заголовка</span><input style="max-width:100%" type="file" accept=".txt,.csv" name="file"></label></div>
 <label class="field"><span class="flab">Начало по местному времени</span><input class="inp" type="datetime-local" name="start" required></label>`
 }
 <label class="field"><span class="flab">${!Array.isArray(offers) ? "Продлить на" : "Срок в днях · оставь пустым для бессрочного доступа"}</span><input class="inp" type="number" min="1" max="36500" name="days" ${!Array.isArray(offers) ? 'placeholder="Дней" required' : ""}></label>
 <label class="field"><span class="flab">Причина</span><input class="inp" name="reason" required maxlength="300"></label>
 <div data-preview class="adm-stack" style="overflow-wrap:anywhere"></div>
 <button class="btn sm pri" type="submit">Проверить выдачу</button><p class="fine" role="status"></p></form>`;
}
