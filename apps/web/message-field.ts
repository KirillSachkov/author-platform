export const messageField = `<div data-composer class="adm-stack">
<span class="flab">Сообщение</span>
<div data-style-tools>
<div data-toolbar class="adm-actions" role="group" aria-label="Оформление выделенного текста"></div>
<div data-link-form hidden><label class="field"><span class="flab">Адрес ссылки HTTPS</span>
<input class="inp" data-address type="text" inputmode="url" autocomplete="off"></label>
<div class="adm-actions"><button type="button" class="btn pri sm" data-link-apply>Добавить ссылку</button>
<button type="button" class="btn sec sm" data-link-cancel>Отмена</button></div></div></div>
<div role="textbox" aria-label="Сообщение" aria-multiline="true" aria-required="true" contenteditable="plaintext-only" data-field="text" class="inp"></div>
<p class="fine" data-message-hint>Выдели фрагмент и выбери оформление. Чтобы убрать его, выбери «Без стиля».</p>
<p class="ferr" data-composer-error role="alert"></p>
<details data-message-preview><summary>Предпросмотр сообщения</summary><div data-proof></div></details>
</div>`;
