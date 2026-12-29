import {
  type ClubMonths,
  clubMonths,
  type ClubSales,
} from "../../packages/contracts/commerce.js";

const names: Record<ClubMonths, string> = {
  1: "1 месяц",
  3: "3 месяца",
  6: "6 месяцев",
  12: "12 месяцев",
};
/** The terms in months the author chooses from: the value of the field and its name. */
export const monthChoices = clubMonths.map(
  (months) => [String(months), names[months]] as const,
);
const switches: Record<ClubMonths, keyof ClubSales> = {
  1: "month",
  3: "quarter",
  6: "halfYear",
  12: "year",
};
const terms = [
  ...clubMonths.map((months) => [switches[months], names[months]] as const),
  ["lifetime", "Бессрочно"] as const,
];

export function tariffEditor(sales: ClubSales | null) {
  return `<section class="adm-stack" id="tariff">${tariffForm}${sellingTerms(sales)}</section>`;
}
function sellingTerms(sales: ClubSales | null) {
  if (!sales)
    return '<p class="ferr" role="alert">Не удалось загрузить сроки. Обнови страницу.</p>';
  return `<form class="card adm-form" data-club-sales="${sales.revision}">
 <fieldset style="border: 0; padding: 0; display: grid; gap: 12px"><legend class="h2">Сроки в продаже</legend>
 ${terms.map(([name, title]) => `<label class="row"><input type="checkbox" name="${name}" ${sales[name] ? "checked" : ""}>${title}</label>`).join("")}</fieldset>
 <p class="fine">Покупатели увидят включённые сроки с опубликованной ценой, когда открыт набор. Действующие подписки сохранят прежние условия.</p>
 <button class="btn sec">Сохранить сроки</button><p class="fine" data-club-status role="status"></p></form>`;
}

const tariffForm = `<form class="card adm-form" data-club-tariff>
<h3 class="h2">Тариф клуба</h3>
<label class="field"><span class="flab">Срок</span><select class="inp" name="months">${monthChoices.map(([value, name]) => `<option value="${value}">${name}</option>`).join("")}<option value="lifetime">Бессрочно</option></select></label>
<label class="field"><span class="flab">Оплата</span><select class="inp" name="recurring"><option value="once">Разовая</option><option value="auto">С автопродлением</option><option value="both">На выбор – автопродление или разовая оплата</option></select></label>
<label class="field"><span class="flab">Цена, ₽</span><input class="inp" name="price" type="number" min="0.01" step="0.01" max="21474836.47" required></label>
<label class="field"><span class="flab">Цена со скидкой, ₽ (необязательно)</span><input class="inp" name="discountPrice" type="number" min="0.01" step="0.01" max="21474836.46"></label>
<p class="fine" data-both hidden>Разовая оплата доступна по обычной цене. Скидка и срок скидки относятся только к автопродлению.</p>
<div data-auto hidden>
<label class="field"><span class="flab">Срок скидки</span><select class="inp" name="duration"><option value="first">Первый платёж</option><option value="several">Несколько платежей</option><option value="continuous">До прерывания подписки</option></select></label>
<div data-periods hidden><label class="field"><span class="flab">Число платежей со скидкой</span><input class="inp" type="number" min="2" max="2147483647" name="periods" value="2"></label></div>
<label><input name="notify" type="checkbox"> Предложить новые условия в кабинете действующим подписчикам с тем же сроком</label>
</div>
<p class="fine">Публикация заменит прежнее предложение на этот срок. Условия подписки изменятся только после согласия участника.</p>
<button class="btn pri">Опубликовать предложение</button><p class="fine" data-club-status role="status"></p></form>`;
