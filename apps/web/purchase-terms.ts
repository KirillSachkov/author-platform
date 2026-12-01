import type { Offer } from "./orders.js";
import { price, partKind, partTerm } from "./orders.js";
import { escapeHtml as h } from "./html.js";
export function purchaseSummary(q: NonNullable<Offer["purchaseQuote"]>) {
  return `<p class="fine">${h(q.summary)}</p><p class="fine">Цена до скидки ${price(q.baseAmount)}. Материалы и сообщество ${price(q.materialsAmount)}. Сопровождение ${price(q.supportAmount)}.</p>
    <details class="purchase-terms"><summary>Оферта разовой покупки, редакция ${q.edition}</summary><p><a href="${h(q.url)}">Постоянная ссылка на редакцию</a></p><div style="white-space:pre-wrap">${h(q.text)}</div></details>`;
}

export function purchaseComponents(parts: Offer["parts"]) {
  return `<ul class="fine">${parts.map((p) => `<li>${h(p.title)} · ${partKind(p)} · ${partTerm(p).toLowerCase()}</li>`).join("")}</ul>`;
}
