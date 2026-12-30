import {
  agreementForm,
  fetchPresentation,
  noDocument,
  savedCard,
  unlinking,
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
  nextCharge,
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

function discountLeft(sub: Subscription) {
  if (!sub || sub.reconciling || !["active", "pending"].includes(sub.state))
    return "";
  const {
    amount,
    regular_amount: regular,
    discounted_remaining: remaining,
    months = 1,
  } = sub;
  if (!regular || amount === regular) return "";
  return remaining
    ? limitedPayments(remaining, amount, regular, months, "remaining")
    : sub.state === "active"
      ? "Скидка действует до прерывания подписки"
      : "";
}

const renews = (sub: Subscription) =>
  !!sub &&
  ["pending", "binding_missing", "issuing", "active"].includes(sub.state);
const cardName = (sub: NonNullable<Subscription>) =>
  !sub.last4 && ["pending", "binding_missing"].includes(sub.state)
    ? "Карта не подтверждена"
    : savedCard(sub.last4);
// One matter in a line. A line that leads nowhere only tells the state.
const matter = (name: string, state: string, route = "", id = "") => {
  const text = `<span class="rt"><span class="rtt"${id ? ` id="${id}-name"` : ""}>${name}</span>${state ? `<span class="rts"${id ? ` id="${id}-state"` : ""}>${state}</span>` : ""}</span>`;
  return route
    ? `<a class="row" href="${route}">${text}<span class="mutc">${chevron}</span></a>`
    : `<div class="row">${text}</div>`;
};
// The renewal and the card are separate matters: each has a screen of its own.
function matters(sub: Subscription) {
  if (!sub) return "";
  // While the bank decides about a charge already sent, nothing is promised.
  const text = {
    binding_missing: `${renewalMessages.binding_missing}. Для ручной оплаты следующего периода отключи автопродление и выбери тариф`,
    pending: renewalMessages.pending,
    issuing:
      "Оплата получена. Готовим доступ в клуб. Повторно платить не нужно",
    active: "",
    cancelled: sub.dateMoved
      ? `Не включилось: ${renewalMessages.dateMoved}`
      : sub.reconciling
        ? "Отключено"
        : "Отключено, списаний не будет",
    declined: sub.reconciling ? "" : "Оплата не прошла",
    prepaid: sub.reconciling
      ? "Клуб оплачен разово"
      : "Клуб оплачен разово, списаний не будет",
    refunded: "Отключено после возврата",
  }[sub.state];
  const discount = discountLeft(sub);
  const next = sub.foreignOrder
    ? "Списание приостановлено до сверки оплаты в Prodamus. Если передумали платить, обратитесь в поддержку для закрытия ссылки."
    : sub.reconciling
      ? `${renewalMessages.reconciling}. Здесь появится итог проверки.`
      : sub.state === "active" && sub.next_due
        ? nextCharge(
            sub.amount,
            sub.next_due,
            // The payments left at a discount are named with the period.
            discount && sub.discounted_remaining ? 1 : sub.months,
          )
        : "";
  const status = [text, next, discount].filter(Boolean).join(". ");
  return (
    (renews(sub)
      ? matter("Отключить автопродление", status, "/club/renewal", "renewal")
      : sub.resume
        ? matter("Включить автопродление", status, "/club/resume", "renewal")
        : matter("Автопродление", status, "", "renewal")) +
    (sub.prohibited
      ? matter(
          "Способ оплаты",
          sub.last4 ? cardName(sub) + " отвязана" : "Карта отвязана",
        )
      : matter("Способ оплаты", cardName(sub), "/club/card"))
  );
}
function restoring(restore: z.infer<typeof restorationView>) {
  return restore
    ? `<section class="card enrollment-card"><h2 class="h2">Восстановление подписки</h2><p>Банк отклонил продление. Чтобы сохранить прежние условия, оплати ${price(restore.amount)} вручную ${restoreUntil(restore.until)}. Доступ вернётся после оплаты.</p><a class="btn btn-acc" data-restore-club href="/offers/${restore.offer}?restore=${restore.parent}">Восстановить подписку</a></section>`
    : "";
}
function subscriptionNotices(
  sub: Subscription,
  presentation: ClubPresentation | undefined,
) {
  if (!sub) return "";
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
  const warning = sub.foreignOrder
    ? `<p><a class="link" href="/orders/${sub.foreignOrder}">Вернуться к оплате</a></p>`
    : sub.notice
      ? `<div class="card adm-after" role="status"><p>${h(sub.notice.message)}</p>${sub.notice.outcome !== "delivered" ? "<p>Доставку напоминания подтвердить не удалось.</p>" : ""}</div>`
      : "";
  return warning + change;
}
function membership(data: Club | null) {
  if (!data) return "";
  if (data.lifetime) return '<p class="lead">Бессрочный доступ в клуб</p>';
  const until = data.expires ?? data.previous;
  if (!until) return "";
  return `<p class="lead">${data.expires ? "Клуб до" : "Клуб закончился"} ${membershipDate(until)}</p>`;
}
// A purchase that has not been paid yet has no charges to turn off: it only waits to go on.
function unpaidOrder(order: OrderView | undefined) {
  return order
    ? `<section class="card enrollment-card"><h2 class="h2">${order.state === "unknown" ? orderState(order) : "Оплата не завершена"}</h2><p class="lead">${h(orderTitle(order))} · ${price(order.amount)}</p><a class="btn btn-acc" href="/orders/${order.id}">К заказу</a></section>`
    : "";
}
function payments(orders: OrderView[]) {
  const [last, ...earlier] = orders.filter((o) => o.paid);
  return !last
    ? ""
    : earlier.length
      ? matter("Заказы и чеки", "", "/orders")
      : matter(
          "Заказ и чек",
          last.state === "issued" ? "" : orderState(last),
          "/orders/" + last.id,
        );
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
    get("commerce/subscription?paid=1&resume=1"),
    cabinetOrNull(cookie),
    readOrders(cookie).catch(() => []),
  ]);
  if (!club.ok && club.status !== 401) throw new Error("Club unavailable");
  const data = club.ok ? clubView.parse(await club.json()) : null;
  const sub = recurring.ok
    ? subscriptionView.parse(await recurring.json())
    : null;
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
  const { sub } = view;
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
  const list = matters(sub) + payments(purchases);
  const support = buyerSupportLink();
  const help = support ? `<p class="fine club-entry">${support}</p>` : "";
  return clubScreen(
    cabinet,
    "Подписка",
    cabinet && hasSite(cabinet)
      ? backBar("Кабинет", "/account")
      : homeBar(cabinet),
    `<h1 class="h1">Подписка</h1>${about}${membership(data)}${opening ? "" : unpaidOrder(begun)}${restoring(opening || engaged ? null : view.restore)}${list ? `<div class="rows">${list}</div>` : ""}${subscriptionNotices(sub, view.presentation)}${data?.lifetime ? "" : sales}${signIn}${help}<p class="ferr" data-club-status role="status"></p>`,
  );
}
function clubScreen(
  cabinet: Cabinet | null,
  title: string,
  bars: string,
  body: string,
) {
  return cabinetPage({
    title,
    cabinet,
    section: "home",
    profile: Boolean(cabinet),
    menu: cabinet ? profileMenu("profile") : [],
    bars,
    body: `<div class="page cpage narrow clubp subp">${body}</div>`,
    scripts: ["/club.js"],
  });
}

export const clubSteps = ["renewal", "card", "unlink"] as const;
export type ClubStep = (typeof clubSteps)[number] | "resume";
export const clubStepRoute = new RegExp(
  `^/club/(resume|${clubSteps.join("|")})$`,
);
/** A question about the renewal or the card. Undefined when there is nothing to ask. */
export function clubStepPage(
  step: ClubStep,
  sub: Subscription,
  expires: string | null,
  cabinet: Cabinet | null,
) {
  if (!sub || (step === "renewal" ? !renews(sub) : sub.prohibited)) return;
  const stays = expires ? `Клуб останется до ${membershipDate(expires)}.` : "";
  const card = cardName(sub);
  const ask = (
    title: string,
    text: string[],
    button: string,
    back: { label: string; route: string },
  ) =>
    clubScreen(
      cabinet,
      title,
      backBar(back.label, back.route),
      `<section data-refusal><h1 class="h1">${title}</h1><p class="lead">${text.filter(Boolean).join(" ")}</p><div class="subask">${button}<a class="btn btn-line" href="${back.route}">Оставить</a></div><p class="ferr" data-sale-status role="status"></p></section>`,
    );
  const subscription = { label: "Подписка", route: "/club" };
  if (step === "resume") {
    const terms = sub.resume;
    if (!terms || sub.state !== "cancelled") return;
    return clubScreen(
      cabinet,
      "Включить автопродление",
      backBar(subscription.label, subscription.route),
      `<h1 class="h1">Включить автопродление</h1>
    <form class="club-conditions subask" data-resumption="${sub.id}" data-digest="${terms.digest}">
    <label class="pcons"><input type="checkbox" required autocomplete="off" name="agreed"><span>${h(terms.permission)}<small>${h(terms.next)}</small></span></label>
    <details><summary>Подробнее</summary><p>${h(terms.limits)}</p><p>${h(terms.reminder)}</p><a class="link" href="/club-terms/${terms.edition}#renewal" target="_blank" rel="noopener">Условия автопродления</a></details>
    <button class="btn btn-acc" disabled type="submit" data-done="/club">Включить</button>
    <a class="btn btn-line" href="/club">Оставить выключенным</a>
    <p role="status" class="ferr" data-club-status></p></form>`,
    );
  }
  if (step === "renewal")
    return ask(
      "Отключить автопродление?",
      [
        stays,
        sub.prohibited || ["pending", "binding_missing"].includes(sub.state)
          ? ""
          : "Карта останется привязанной.",
        sub.reconciling ? unlinking.sent : "",
      ],
      `<button type="button" class="btn btn-acc" data-stop-renewal="${sub.id}" data-done="/club">Отключить</button>`,
      subscription,
    );
  if (step === "unlink")
    return ask(
      sub.last4 ? `Отвязать карту •••• ${sub.last4}?` : "Отвязать карту?",
      [
        renews(sub) ? unlinking.stops : "Новых списаний с этой карты не будет.",
        stays,
        unlinking.sent,
      ],
      `<button type="button" class="btn btn-acc" data-refuse-charges="${sub.id}" data-done="/club">Отвязать</button>`,
      { label: "Способ оплаты", route: "/club/card" },
    );
  return clubScreen(
    cabinet,
    "Способ оплаты",
    backBar(subscription.label, subscription.route),
    `<h1 class="h1">Способ оплаты</h1><p class="lead">${card}</p><div class="rows">${matter("Отвязать карту", "", "/club/unlink")}</div>`,
  );
}
export async function clubStep(step: ClubStep, cookie: string) {
  const get = (path: string) =>
    fetch(new URL("/api/v1/" + path, process.env.API_URL), {
      headers: { cookie, ...extendedClubPlans },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  const [club, recurring, cabinet] = await Promise.all([
    get("courses/club"),
    get("commerce/subscription?paid=1&resume=1"),
    cabinetOrNull(cookie),
  ]);
  // A guest has no renewal: the subscription page offers to sign in.
  if (club.status === 401 || recurring.status === 401) return;
  if (!club.ok || !recurring.ok) throw new Error("Subscription unavailable");
  return clubStepPage(
    step,
    subscriptionView.parse(await recurring.json()),
    clubView.parse(await club.json()).expires,
    cabinet,
  );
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
