export const tariffForm = `<form class="card adm-form" id="tariff" data-club-tariff>
<h3 class="h2">Тариф клуба</h3>
<label class="field"><span class="flab">Срок</span><select class="inp" name="months"><option value="1">1 месяц</option><option value="6">6 месяцев</option><option value="12">12 месяцев</option></select></label>
<label class="field"><span class="flab">Оплата</span><select class="inp" name="recurring"><option value="once">Разовая</option><option value="auto">С автопродлением</option></select></label>
<label class="field"><span class="flab">Цена, ₽</span><input class="inp" name="price" type="number" min="0.01" step="0.01" max="21474836.47" required></label>
<label class="field"><span class="flab">Цена со скидкой, ₽ (необязательно)</span><input class="inp" name="discountPrice" type="number" min="0.01" step="0.01" max="21474836.46"></label>
<div data-auto hidden>
<label class="field"><span class="flab">Срок скидки</span><select class="inp" name="duration"><option value="first">Первый платёж</option><option value="several">Несколько платежей</option><option value="continuous">До прерывания подписки</option></select></label>
<div data-periods hidden><label class="field"><span class="flab">Число платежей со скидкой</span><input class="inp" type="number" min="2" max="2147483647" name="periods" value="2"></label></div>
<label><input name="notify" type="checkbox"> Предложить новые условия в кабинете действующим подписчикам с тем же сроком</label>
</div>
<p class="fine">Публикация заменит прежнее предложение на этот срок. Условия подписки изменятся только после согласия участника.</p>
<button class="btn pri">Опубликовать предложение</button><p class="fine" data-club-status role="status"></p></form>`;
