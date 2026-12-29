import {
  agreementForm,
  fetchPresentation,
  noDocument,
  refusal,
} from "./club-agreement-page.js";
import {
  membershipDate,
  type ClubPresentation,
} from "../../packages/contracts/club-agreement.js";
import { tariffEditor } from "./tariff-form.js";
import {
  enrollmentForm,
  enrollmentNotice,
  plannedWindows,
} from "./enrollment-page.js";
import { readWindowsState } from "./crm-waitlist-page.js";
import {
  enrollmentView,
  enrollmentSettings,
} from "../../packages/contracts/club-enrollment.js";
import { z } from "zod";
import { clubView } from "../../packages/contracts/club.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import {
  clubSales,
  restorationView,
  extendedClubPlans,
  recurringClub,
  offer,
  subscriptionView,
  type OrderView,
} from "../../packages/contracts/commerce.js";
import {
  backBar,
  cabinetOrNull,
  cabinetPage,
  hasSite,
  homeBar,
  profileMenu,
  longDate,
} from "./cabinet-shell.js";
import { buyerSupportLink } from "./buyer-support.js";
import { adminHead, adminRow, adminShell, rowLink } from "./admin-shell.js";
import { authorGuides } from "./author-routes.js";
import { icon, workIcon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import {
  clubPart,
  begunClub,
  cadence,
  discountTerms,
  limitedPayments,
  clubTerm,
  orderDate,
  orderState,
  renewalMessages,
  orderTitle,
  restoreUntil,
  price,
  readOrders,
  type Offer,
} from "./orders.js";

type Club = z.infer<typeof clubView>;
type Subscription = z.infer<typeof subscriptionView>;
const head = (title: string) =>
  `<div class="sh"><h2 class="h2">${title}</h2></div>`;
const chevron = workIcon("chev", 16);

// A payment leads to its order.
export function paymentRow(order: OrderView) {
  const club = Boolean(clubPart(order.parts));
  const date = orderDate(order);
  const state = order.state === "issued" ? "" : orderState(order);
  return `<a class="row" href="/orders/${order.id}"><span class="pl${club ? " gold" : ""}">${club ? icon("crown", 18) : workIcon("grid", 18)}</span><span class="rt"><span class="rtt">${h(orderTitle(order))}</span><span class="rts">${[date, state].filter(Boolean).join(" · ")}</span></span><span style="font-weight: 700">${price(order.amount)}</span><span style="color: var(--mfg)">${chevron}</span></a>`;
}

function subscriptionPrices(sub: Subscription) {
  if (!sub || sub.reconciling || !["active", "pending"].includes(sub.state))
    return { plan: "", discount: "" };
  const {
    amount,
    regular_amount: regular,
    discounted_remaining: remaining,
    months = 1,
  } = sub;
  const discounted = regular && amount !== regular;
  if (discounted && remaining)
    return {
      plan: limitedPayments(remaining, amount, regular, months, "remaining"),
      discount:
        sub.state === "active"
          ? `Осталось платежей со скидкой – ${remaining}, затем по ${price(regular)}`
          : "",
    };
  return {
    plan: price(amount) + (months === 1 ? " в месяц" : " " + cadence(months)),
    discount:
      sub.state === "active" && discounted
        ? "Скидка действует до прерывания подписки"
        : "",
  };
}

function renewal(
  sub: Subscription,
  discount: string,
  restore: z.infer<typeof restorationView>,
  presentation: ClubPresentation | undefined,
) {
  if (restore)
    return `<div class="card" style="display: grid; gap: 12px; margin-top: 12px"><h2 class="h2">Восстановление подписки</h2><p>Банк отклонил продление. Чтобы сохранить прежние условия, оплати ${price(restore.amount)} вручную ${restoreUntil(restore.until)}. Доступ вернётся после оплаты.</p><a class="btn btn-acc" data-restore-club href="/offers/${restore.offer}?restore=${restore.parent}">Восстановить подписку</a></div>${sub ? refusal(sub.id, sub.prohibited, sub.last4) : ""}`;
  if (!sub) return "";
  const text = {
    binding_missing: `${renewalMessages.binding_missing}. Для ручной оплаты следующего периода отключи автопродление и выбери тариф`,
    pending: renewalMessages.pending,
    issuing:
      "Оплата получена. Готовим доступ в клуб. Повторно платить не нужно",
    active: "",
    cancelled: "Отключено",
    declined: sub.reconciling ? "" : "Оплата не прошла",
    prepaid: "Клуб оплачен разово",
    refunded: "Отключено после возврата",
  }[sub.state];
  const next = sub.foreignOrder
    ? "Списание приостановлено до сверки оплаты в Prodamus. Если передумали платить, обратитесь в поддержку для закрытия ссылки."
    : sub.reconciling
      ? `${renewalMessages.reconciling}. Здесь появится итог проверки.`
      : sub.state === "active" && sub.next_due
        ? `Следующее списание ${price(sub.amount)} · ${membershipDate(sub.next_due)}`
        : "";
  const proposal = sub.proposal;
  let change = "";
  if (
    proposal &&
    proposal.months !== null &&
    sub.state === "active" &&
    sub.next_due &&
    !sub.reconciling
  ) {
    const date = membershipDate(sub.next_due);
    const start = proposal.discount?.periods
      ? `Списания с ${date}.`
      : `С ${date} – ${price(proposal.amount)} ${cadence(proposal.months)}.`;
    change = `<div class="card adm-after"><h2 class="h2">Новые условия клуба</h2><p>${start} ${discountTerms(proposal, proposal.amount)}</p><p>Без подтверждения сохранится прежний график платежей.</p>${presentation ? `<form class="club-conditions" data-proposal>${agreementForm(presentation)}<button type="submit" class="btn pri" data-accept-tariff="${proposal.id}" data-parent="${sub.id}" data-due="${sub.next_due}">Принять новые условия</button><p role="status" data-club-status></p></form>` : noDocument}</div>`;
  }
  const on = ["pending", "binding_missing", "issuing", "active"].includes(
    sub.state,
  );
  const status = [text, next, discount].filter(Boolean).join(". ");
  const warning = sub.foreignOrder
    ? `<p><a class="link" href="/orders/${sub.foreignOrder}">Вернуться к оплате</a></p>`
    : sub.notice
      ? `<div class="card adm-after" role="status"><p>${h(sub.notice.message)}</p>${sub.notice.outcome !== "delivered" ? "<p>Доставку напоминания подтвердить не удалось.</p>" : ""}</div>`
      : "";
  return `<div class="rows" style="margin-top: 12px"><div class="row"><span class="rt"><span class="rtt" id="renewal-name">Автопродление</span>${status ? `<span class="rts" id="renewal-state">${status}</span>` : ""}</span>${on ? `<button type="button" class="sw on" role="switch" aria-checked="true" aria-label="Отключить автопродление" data-stop-renewal="${sub.id}"></button>` : ""}</div>${refusal(sub.id, sub.prohibited, sub.last4)}</div>${warning}${change}`;
}
function membership(data: Club | null, plan: string, tariffs: Offer[]) {
  if (!data) return "";
  if (data.lifetime)
    return '<div class="card ink">Клуб · Бессрочный доступ</div>';
  const until = data.expires ?? data.previous;
  if (!until) return "";
  const annual = tariffs.find((t) => clubPart(t.parts)?.months === 12);

  const dark = "background: oklch(0.33 0.014 128); color: var(--inkfg)";
  const button =
    data.expires && annual
      ? `<a class="btn sm" style="${dark}" href="/offers/${annual.id}">Перейти на год</a>`
      : "";
  return `<div class="card ink" style="margin-top: 18px; border: 0; display: flex; flex-direction: column; gap: 6px; padding: 20px"><span style="color: var(--gold)">${icon("crown", 26)}</span><span style="font-size: 24px; font-weight: 800; letter-spacing: -0.03em; margin-top: 6px">${data.expires ? "До" : "Закончился"} ${longDate(until, "ifDifferent").replace(/\s*г\.$/, "")}</span>${plan ? `<span class="mut" style="font-size: 15px">${plan}</span>` : ""}${button ? `<div style="margin-top: 12px">${button}</div>` : ""}</div>`;
}
// A purchase that has not been paid yet has no charges to turn off: it only waits to go on.
function unpaidOrder(order: OrderView | undefined) {
  return order
    ? `<section class="card enrollment-card"><h2 class="h2">${order.state === "unknown" ? orderState(order) : "Оплата не завершена"}</h2><p class="lead">${h(orderTitle(order))} · ${price(order.amount)}</p><a class="btn btn-acc" href="/orders/${order.id}">К заказу</a></section>`
    : "";
}
function payments(orders: OrderView[]) {
  const paid = orders.filter((o) => o.paid);
  return paid.length
    ? head("Платежи") +
        `<div class="rows">${paid.map(paymentRow).join("")}</div>`
    : "";
}
// The only list of the page needs no caption of its own.
function tariffList(tariffs: Offer[], title: string) {
  const list = tariffs
    .map(
      (o) =>
        `<a class="row" href="/offers/${o.id}"><span class="pl gold">${icon("crown", 18)}</span><span class="rt"><span class="rtt">${clubTerm(clubPart(o.parts)!.months)}</span><span class="rts">${recurringClub(o.parts) ? "С автопродлением" : "Разовая оплата"} ${discountTerms(clubPart(o.parts), o.amount)}</span></span><span style="font-weight: 700">${price(o.amount)}</span><span style="color: var(--mfg)">${chevron}</span></a>`,
    )
    .join("");
  return `<div id="tariffs">${title ? head(title) : ""}${list ? `<div class="rows">${list}</div>` : '<p class="empty">Предоплата пока недоступна</p>'}</div>`;
}
function selection(data: Club) {
  const badge = { archived: "В архиве", included: "По клубу", available: "" };
  const action = {
    included: "В архив",
    archived: "Восстановить",
    available: "Добавить",
  };
  const entries = (kind: "course" | "material") => {
    const items = data.items.filter((e) => e.kind === kind);
    const categories =
      kind === "material"
        ? [...new Set(items.map((e) => e.category ?? null))]
        : [null];
    return categories
      .map((category) => {
        const rows = items
          .filter((e) => kind === "course" || (e.category ?? null) === category)
          .map((e) => {
            const route =
              kind === "course"
                ? `/courses/${e.id}?published=1`
                : "/lessons/" + e.id;
            return `<div class="row"><input type="checkbox" data-include-kind="${kind}" value="${e.id}" aria-label="Выбрать ${h(e.title)}"><a class="rt" href="${route}"><span class="rtt">${h(e.title)}</span><span class="rts">${badge[e.state]}</span></a><button type="button" class="btn sm sec" data-club-action="${e.state === "included" ? "archive" : "include"}" data-kind="${kind}" data-id="${e.id}">${action[e.state]}</button></div>`;
          })
          .join("");
        const label =
          kind === "material" && categories.length > 1
            ? `<p class="lead" style="margin: 14px 0 8px">${h(category ?? "Без категории")}</p>`
            : "";
        return rows ? `${label}<div class="rows">${rows}</div>` : "";
      })
      .join("");
  };
  const tools = `<div class="card" style="margin-top: 12px; display: flex; flex-direction: column; gap: 12px"><button type="button" class="btn pri" data-include-selected>Добавить выбранные в клуб</button><form data-category style="display: flex; flex-direction: column; gap: 12px"><label class="field"><span class="flab">Категория выбранных материалов</span><input class="inp" name="category" maxlength="200" placeholder="Например, Звук"></label><button class="btn sec">Применить категорию</button></form></div>`;
  return `${head("Курсы клуба")}${entries("course") || '<p class="empty">В подборке пока нет курсов</p>'}${head("Материалы клуба")}${entries("material") || '<p class="empty">В подборке пока нет материалов</p>'}${tools}`;
}

// A message about the sales carries its number, so the statistics know who followed it.
const noticeQuery = (value: string | null | undefined) =>
  value ? "&notice=" + encodeURIComponent(value) : "";
export async function clubPage(cookie: string, followed?: string | null) {
  const get = (path: string) =>
    fetch(new URL("/api/v1/" + path, process.env.API_URL), {
      headers: {
        cookie,
        ...extendedClubPlans,
      },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  const [club, catalog, recurring, cabinet, orders] = await Promise.all([
    get("courses/club"),
    get("commerce/offers?enrollment=1" + noticeQuery(followed)),
    get("commerce/subscription"),
    cabinetOrNull(cookie),
    readOrders(cookie).catch(() => []),
  ]);
  if (!club.ok && club.status !== 401) throw new Error("Club unavailable");
  const data = club.ok ? clubView.parse(await club.json()) : null;
  const sub = recurring.ok
    ? subscriptionView.parse(await recurring.json())
    : null;
  // The charges of an order that restores the club can be turned off before it is paid.
  const recovery =
    sub && ["declined", "cancelled"].includes(sub.state) && !sub.reconciling
      ? await get("commerce/club-restoration")
      : null;
  const restore = recovery?.ok
    ? restorationView.parse(await recovery.json())
    : null;
  const proposal = sub?.proposal;
  const presentation =
    proposal && sub.next_due && sub.state === "active" && !sub.reconciling
      ? await fetchPresentation(cookie, {
          offer: proposal.id,
          parent: sub.id,
          due: sub.next_due,
        }).catch(() => undefined)
      : undefined;
  const product = presentation && clubPart(presentation.parts);
  const matches =
    proposal &&
    product &&
    presentation?.amount === proposal.amount &&
    product.months === proposal.months &&
    product.recurring === proposal.recurring &&
    proposal.discount?.regularAmount === product.discount?.regularAmount &&
    proposal.discount?.periods === product.discount?.periods;

  const { offers, enrollment } = z
    .object({ offers: z.array(offer), enrollment: enrollmentView.optional() })
    .parse(await catalog.json());
  return subscriptionPage({
    data,
    sub,
    restore,
    presentation: matches ? presentation : undefined,
    offers,
    enrollment,
    orders,
    cabinet,
  });
}

interface SubscriptionPage {
  data: Club | null;
  sub: Subscription;
  restore: z.infer<typeof restorationView>;
  presentation?: ClubPresentation | undefined;
  offers: Offer[];
  enrollment?: z.infer<typeof enrollmentView> | undefined;
  orders: OrderView[];
  cabinet: Cabinet | null;
}
export function subscriptionPage(view: SubscriptionPage) {
  const { data, enrollment, cabinet } = view;
  const purchases = view.orders.filter((o) => clubPart(o.parts));
  const begun = begunClub(purchases);
  // Until the payment there is no subscription to speak of: the plan is only in its order.
  const sub =
    (begun && view.sub?.state === "pending") ||
    (purchases.length && !purchases.some((o) => o.paid))
      ? null
      : view.sub;
  const { plan, discount } = subscriptionPrices(sub);
  const closed = enrollment && enrollment.mode !== "open";
  // The plan that already renews itself is not offered once more.
  const current = (o: Offer) => {
    const club = clubPart(o.parts);
    return (
      sub?.state === "active" &&
      club?.recurring &&
      !club.discount &&
      club.months === (sub.months ?? 1) &&
      o.amount === sub.amount
    );
  };
  const all = view.offers.filter((o) => clubPart(o.parts));
  const tariffs = closed
    ? []
    : all.filter((o) => !current(o) && o.id !== begun?.offer);
  // While a payment is opening the club, a second one is not offered.
  const opening = purchases.some((o) => o.state === "paid");
  const notice =
    enrollment && !opening && (closed || enrollment.waiting)
      ? enrollmentNotice(enrollment, data ? undefined : "/club")
      : "";
  const opened = data && (data.lifetime || (data.expires ?? data.previous));
  // An order that takes the only payment of the club leaves nothing else to choose.
  const engaged =
    begun &&
    (begun.state === "unknown" ||
      recurringClub(begun.parts) ||
      clubPart(begun.parts)?.months === null);
  const caption =
    begun || (data?.expires && sub?.state === "active")
      ? "Другие тарифы"
      : opened
        ? "Продлить"
        : purchases.some((o) => o.paid)
          ? "Тарифы"
          : "";
  const sales =
    notice +
    (closed || engaged || opening || (all.length && !tariffs.length)
      ? ""
      : tariffList(tariffs, caption));
  const about =
    opened || begun
      ? ""
      : '<p class="lead">Клуб sachkov.dev: курсы, эфиры и все материалы.</p>';
  const signIn =
    data || notice
      ? ""
      : '<p class="fine club-entry">Уже есть подписка? <a class="link" href="/account?returnTo=%2Fclub">Войти</a></p>';
  const support = buyerSupportLink();
  const help = support ? `<p class="fine club-entry">${support}</p>` : "";
  return cabinetPage({
    title: "Подписка",
    cabinet,
    section: "home",
    profile: Boolean(cabinet),
    menu: cabinet ? profileMenu("profile") : [],
    bars:
      cabinet && hasSite(cabinet)
        ? backBar("Кабинет", "/account")
        : homeBar(cabinet),
    body: `<div class="page cpage narrow clubp"><h1 class="h1">Подписка</h1>${about}${opening ? "" : unpaidOrder(begun)}${membership(data, plan, engaged || opening ? [] : tariffs)}${renewal(sub, discount, opening ? null : view.restore, view.presentation)}${payments(purchases)}${data?.lifetime ? "" : sales}${signIn}${help}<p class="ferr" data-club-status role="status"></p></div>`,
    scripts: ["/club.js"],
  });
}

// The author chooses what the club holds and opens its prices.
export async function clubAdminPage(cookie: string) {
  const windows = readWindowsState(cookie);
  const [reply, settings, sales] = await Promise.all(
    ["courses/club", "commerce/club-enrollment", "commerce/club-sales"].map(
      (path) =>
        fetch(new URL("/api/v1/" + path, process.env.API_URL), {
          headers: { cookie, ...extendedClubPlans },
          redirect: "error",
          signal: AbortSignal.timeout(10000),
        }),
    ),
  );
  const state = await windows;
  const plan = settings?.ok
    ? enrollmentSettings.parse(await settings.json())
    : null;
  // The one schedule of this form is not a window yet.
  const planned =
    typeof state === "number" || plan?.window ? null : plannedWindows(state);
  const form = plan
    ? (planned ?? enrollmentForm(plan))
    : '<p class="ferr" role="alert">Настройки набора недоступны. Обнови страницу.</p>';
  if (!reply?.ok) throw new Error("Club unavailable");
  const guides = adminRow({
    icon: "stack",
    title: "Подборки и навигация",
    sub: "Порядок материалов для участников",
    route: authorGuides,
    aside: rowLink("Открыть"),
  });
  return adminShell({
    title: "Клуб",
    active: "club",
    narrow: true,
    scripts: ["/club.js"],
    body: `${adminHead("Клуб")}<div class="rows adm-after">${guides}</div>${form}${selection(clubView.parse(await reply.json()))}<p class="ferr" data-club-status role="status"></p><div class="adm-after"><a class="btn sec" href="#tariff">Тариф клуба</a>${tariffEditor(sales?.ok ? clubSales.parse(await sales.json()) : null)}</div>`,
  });
}
