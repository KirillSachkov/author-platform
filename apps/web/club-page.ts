import { publishedGuides } from "./club-guides-page.js";
import { onboarding } from "./onboarding.js";
import { clubView } from "../../packages/contracts/club.js";
import { offer, subscriptionView } from "../../packages/contracts/commerce.js";
import { z } from "zod";
import { escapeHtml as h } from "./html.js";

export async function clubContent(cookie: string, home = false) {
  const get = (path: string) =>
    fetch(new URL("/api/v1/" + path, process.env.API_URL), {
      headers: { cookie },
      redirect: "error",
    });
  const membership = await get("courses/club");
  const data = membership.ok ? clubView.parse(await membership.json()) : null;
  if (!membership.ok && membership.status !== 401)
    throw new Error("Club unavailable");
  if (home && !data?.expires)
    return data?.author || data?.previous
      ? '<section class="panel"><h2>Клуб</h2><a href="/club">' +
          (data.author ? "Управлять клубом" : "Возобновить участие") +
          "</a></section>"
      : "";
  const [catalog, recurring] = home
    ? [null, null]
    : await Promise.all([get("commerce/offers"), get("commerce/subscription")]);
  const sub = recurring?.ok
    ? subscriptionView.parse(await recurring.json())
    : null;
  const stateText = {
    binding_missing:
      "Клуб оплачен. Банк пока не подтвердил привязку карты. Для ручной оплаты следующего периода отключи автопродление и выбери тариф",
    pending: "Ожидаем подтверждения оплаты и привязки карты",
    active: "Автопродление включено",
    cancelled: "Автопродление отключено",
    declined: "Банк отклонил оплату. Выбери тариф для ручной оплаты",
    prepaid: "Клуб оплачен разово",
    refunded: "Автопродление отключено после возврата",
  };
  const recurringView = sub
    ? `<section><h2>Ежемесячная оплата</h2><p>${stateText[sub.state]}.</p>${sub.reconciling ? "<p>Уточняем результат списания в банке. Здесь появится итог проверки.</p>" : sub.state === "active" && sub.next_due ? `<p>Следующее списание ${(sub.amount / 100).toLocaleString("ru-RU")} ₽ · ${new Date(sub.next_due).toLocaleDateString("ru-RU", { timeZone: "UTC" })} (UTC)</p>` : ""}${["pending", "binding_missing", "active"].includes(sub.state) ? `<button data-stop-renewal="${sub.id}">Отключить автопродление</button>` : ""}</section>`
    : "";
  const tariffs = z
    .object({ offers: z.array(offer) })
    .parse(catalog ? await catalog.json() : { offers: [] })
    .offers.filter((o) => o.parts.some((p) => p.kind === "club"));
  const offers = tariffs
    .map(
      (o) =>
        `<p><a href="/offers/${o.id}">${h(o.title)}</a> · ${new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" }).format(o.amount / 100)}</p>`,
    )
    .join("");
  const section = (kind: "course" | "material", category?: string | null) =>
    (data?.items ?? [])
      .filter(
        (e) =>
          e.kind === kind &&
          (category === undefined || (e.category ?? null) === category) &&
          (!home || e.state !== "available"),
      )
      .map((e) => {
        const route =
          kind === "course"
            ? "/courses/" + e.id + "?published=1"
            : "/lessons/" + e.id;
        const badge =
          e.state === "archived"
            ? " · В архиве"
            : e.state === "included"
              ? " · По клубу"
              : "";
        const label =
          e.state === "included"
            ? "В архив"
            : e.state === "archived"
              ? "Восстановить"
              : "Добавить";
        return `<article>${!home && data?.author ? `<input type="checkbox" data-include-kind="${kind}" value="${e.id}" aria-label="Добавить ${h(e.title)}">` : ""}<a href="${route}">${h(e.title)}</a>${badge}${!home && data?.author ? ` <button data-club-action="${e.state === "included" ? "archive" : "include"}" data-kind="${kind}" data-id="${e.id}">${label}</button>` : ""}</article>`;
      })
      .join("");
  const categories = [
    ...new Set(
      (data?.items ?? [])
        .filter((i) => i.kind === "material")
        .map((i) => i.category ?? null),
    ),
  ];
  const materials = categories
    .map(
      (c) =>
        (c
          ? "<h3>" + h(c) + "</h3>"
          : categories.length > 1
            ? "<h3>Без категории</h3>"
            : "") + section("material", c),
    )
    .join("");
  if (home)
    return `<section class="panel"><h2>Клуб</h2><p>Оплачено до ${h(new Date(data!.expires!).toLocaleDateString("ru-RU", { timeZone: "UTC" }))} (UTC)</p><a href="/club">Участие и оплата</a>${onboarding("club")}<h3>Курсы по клубу</h3>${section("course")}<h3>Материалы по клубу</h3>${materials}</section>${await publishedGuides(cookie)}`;
  return `${data?.author ? '<p><a href="/club?edit=1">Подборки и навигация</a></p>' : ""}<p>${data?.expires ? "Оплачено до " + new Date(data.expires).toLocaleString("ru-RU", { timeZone: "UTC" }) + " UTC" : data?.previous ? "Участие закончилось " + new Date(data.previous).toLocaleDateString("ru-RU", { timeZone: "UTC" }) + ". Выбери тариф, чтобы вернуться." : data ? "Активного оплаченного периода нет." : '<a href="/account">Войти в кабинет</a>'}</p>${data?.expires || data?.author ? `<section><h2>Курсы</h2>${section("course") || "<p>В подборке пока нет курсов.</p>"}</section><section><h2>Материалы</h2>${materials || "<p>В подборке пока нет материалов.</p>"}</section>` : ""}${data?.author ? `<button data-include-selected>Добавить выбранные в клуб</button><form data-category><label>Категория выбранных материалов <input name="category" maxlength="200" placeholder="Например, Звук"></label><button>Применить категорию</button></form>` : ""}${recurringView}<section><h2>Тарифы клуба</h2>${offers || "<p>Предоплата пока недоступна.</p>"}${data?.author ? '<form data-club-tariff><label>Срок <select name="months"><option value="1">1 месяц с автопродлением</option><option value="6">6 месяцев</option><option value="12">12 месяцев</option></select></label> <label>Цена, ₽ <input name="price" type="number" min="0.01" step="0.01" max="21474836.47" required></label> <button>Опубликовать предложение</button></form>' : ""}</section><p data-club-status role="status"></p><script type="module" src="/club.js"></script>`;
}
