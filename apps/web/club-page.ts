import { clubView } from "../../packages/contracts/club.js";
import { offer } from "../../packages/contracts/commerce.js";
import { z } from "zod";
import { escapeHtml as h } from "./html.js";

export async function clubContent(cookie: string) {
  const get = (path: string) =>
    fetch(new URL("/api/v1/" + path, process.env.API_URL), {
      headers: { cookie },
      redirect: "error",
    });
  const [membership, catalog, recurring] = await Promise.all([
    get("courses/club"),
    get("commerce/offers"),
    get("commerce/subscription"),
  ]);
  const data = membership.ok ? clubView.parse(await membership.json()) : null;
  if (!membership.ok && membership.status !== 401)
    throw new Error("Club unavailable");
  const sub = recurring.ok
    ? z
        .object({
          id: z.uuid(),
          state: z.enum([
            "pending",
            "active",
            "cancelled",
            "declined",
            "prepaid",
            "refunded",
          ]),
          amount: z.int(),
          next_due: z.string().nullable(),
        })
        .nullable()
        .parse(await recurring.json())
    : null;
  const stateText = {
    pending: "Ожидаем подтверждения оплаты и привязки карты",
    active: "Автопродление включено",
    cancelled: "Автопродление отключено",
    declined: "Банк отклонил оплату. Выбери тариф для ручной оплаты",
    prepaid: "Клуб оплачен разово",
    refunded: "Автопродление отключено после возврата",
  };
  const recurringView = sub
    ? `<section><h2>Ежемесячная оплата</h2><p>${stateText[sub.state]}.</p>${sub.state === "active" && sub.next_due ? `<p>Следующее списание ${(sub.amount / 100).toLocaleString("ru-RU")} ₽ · ${new Date(sub.next_due).toLocaleDateString("ru-RU", { timeZone: "UTC" })} (UTC)</p>` : ""}${["pending", "active"].includes(sub.state) ? `<button data-stop-renewal="${sub.id}">Отключить автопродление</button>` : ""}</section>`
    : "";
  const tariffs = z
    .object({ offers: z.array(offer) })
    .parse(await catalog.json())
    .offers.filter((o) => o.parts.some((p) => p.kind === "club"));
  const offers = tariffs
    .map(
      (o) =>
        `<p><a href="/offers/${o.id}">${h(o.title)}</a> · ${new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(o.amount / 100)}</p>`,
    )
    .join("");
  const section = (kind: "course" | "material") =>
    (data?.items ?? [])
      .filter((e) => e.kind === kind)
      .map((e) => {
        const route =
          kind === "course"
            ? "/courses/" + e.id + "?published=1"
            : "/lessons/" + e.id;
        const badge = e.state === "archived" ? " · В архиве" : "";
        const label =
          e.state === "included"
            ? "В архив"
            : e.state === "archived"
              ? "Восстановить"
              : "Добавить";
        return `<article><a href="${route}">${h(e.title)}</a>${badge}${data?.author ? ` <button data-club-action="${e.state === "included" ? "archive" : "include"}" data-kind="${kind}" data-id="${e.id}">${label}</button>` : ""}</article>`;
      })
      .join("");
  return `<p>${data?.expires ? "Оплачено до " + new Date(data.expires).toLocaleString("ru-RU", { timeZone: "UTC" }) + " UTC" : data ? "Активного оплаченного периода нет." : '<a href="/account">Войти в кабинет</a>'}</p>${data?.expires || data?.author ? `<section><h2>Курсы</h2>${section("course") || "<p>В подборке пока нет курсов.</p>"}</section><section><h2>Материалы</h2>${section("material") || "<p>В подборке пока нет материалов.</p>"}</section>` : ""}${recurringView}<section><h2>Тарифы клуба</h2>${offers || "<p>Предоплата пока недоступна.</p>"}${data?.author ? '<form data-club-tariff><label>Срок <select name="months"><option value="1">1 месяц с автопродлением</option><option value="6">6 месяцев</option><option value="12">12 месяцев</option></select></label> <label>Цена, ₽ <input name="price" type="number" min="0.01" step="0.01" max="21474836.47" required></label> <button>Опубликовать предложение</button></form>' : ""}</section><p data-club-status role="status"></p><script type="module" src="/club.js"></script>`;
}
