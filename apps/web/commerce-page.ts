import {
  agreementForm,
  more,
  orderAgreement,
  clubDocumentLink,
  noDocument,
  serveDocument,
  forCheckout,
} from "./club-agreement-page.js";
import {
  membershipDate,
  perPeriod,
  type ClubPresentation,
} from "../../packages/contracts/club-agreement.js";
import { freeClub, type FreeClub } from "../../packages/contracts/free-club.js";
import { connectTelegramRoute } from "../../packages/contracts/telegram.js";
import { sourceTag } from "../../packages/contracts/funnels.js";
import { purchaseSummary, purchaseComponents } from "./purchase-terms.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import {
  recurringClub,
  offer,
  extendedClubPlans,
  commerceBodyBytes,
  orderView,
  subscriptionView,
  linkStatus,
  type LinkStatus,
  methods,
  type Method,
  type OrderView,
  type Part,
} from "../../packages/contracts/commerce.js";
import type { Cabinet } from "../../packages/contracts/cabinet.js";
import { entryScreens, entryScripts } from "./account-page.js";
import { serveSales } from "./admin-sales-page.js";
import { readJsonBody, readPostBody } from "./auth-proxy.js";
import { buyerSupportLink } from "./buyer-support.js";
import {
  backBar,
  readCabinet,
  cabinetPage,
  hasSite,
  homeBar,
  homePlace,
  isMember,
  longDate,
  pagePolicy,
  profileMenu,
  progressOf,
} from "./cabinet-shell.js";
import { paymentRow } from "./club-page.js";
import { clubWindowsPath } from "../../packages/contracts/club-windows.js";
import { personalLinksPath } from "../../packages/contracts/personal-links.js";
import { enrollmentNotice, enrollmentLabels } from "./enrollment-page.js";
import { commerceDestination } from "./entry-route.js";
import { artwork, icon } from "./graphics.js";
import { readGuides } from "./guides-page.js";
import { escapeHtml as h } from "./html.js";
import {
  begunClub,
  clubPart,
  orderState,
  orderTitle,
  readOrders,
  renewalMessages,
  restoreUntil,
  discountTerms,
  foreignLinkHold,
  foreignLinkWait,
  clubTerm,
  coursesIn,
  partKind,
  partRoute,
  partTerm,
  price,
  type Offer,
  nextCharge,
} from "./orders.js";

type Sale = {
  title: string;
  amount: number;
  parts: Part[];
  clubExpiry?: string | null | undefined;
};
const scripts = ["/commerce.js"];
const offerTermsUrl = z.url({ protocol: /^https$/ });
function offerTerms() {
  const url = offerTermsUrl.safeParse(process.env.BUYER_OFFER_TERMS_URL);
  return url.success
    ? `<p class="fine">Оплачивая, ты принимаешь <a href="${h(url.data)}"><u>оферту</u></a></p>`
    : "";
}
// Courses without a wide drawing of their own show the card cover filling it.
function courseCover(name: Cabinet["courses"][number]["cover"] = "first") {
  return name === "first"
    ? artwork("cover-first")
    : artwork("cover-" + name)
        .replace(/ preserveAspectRatio="[^"]*"/, "")
        .replace("<svg ", '<svg preserveAspectRatio="xMidYMid slice" ');
}
// What is bought, beside the form and under the payment's state.
function cover(sale: Sale, cabinet: Cabinet | null) {
  if (clubPart(sale.parts)) return artwork("pcov-club");
  const course = coursesIn(sale)[0];
  const own = cabinet?.courses.find((c) => c.id === course?.id);
  return courseCover(own?.cover);
}
function saleSummary(sale: Sale) {
  const club = clubPart(sale.parts);
  if (club) return clubTerm(club.months);
  const [first] = sale.parts;
  return first && sameTerm(sale.parts)
    ? (sale.parts.length > 1 && coursesIn(sale).length === 1
        ? "Курс и группа"
        : partKind(first)) +
        " · " +
        partTerm(first).toLowerCase()
    : "Разовая оплата";
}
// One course with its group shares a term; anything else is listed in full.
function sameTerm(parts: Part[]) {
  return (
    parts.length === 1 ||
    (coursesIn({ parts }).length === 1 &&
      new Set(parts.map(partTerm)).size === 1)
  );
}
const crown =
  '<svg class="paycrown" viewBox="0 0 100 52" aria-hidden="true"><path d="M0 40l14-34 18 20L50 0l18 26 18-20 14 34z"/><rect y="43" width="100" height="9" rx="3"/></svg>';
function clubName(sale: Sale) {
  const club = clubPart(sale.parts)!;
  if (club.months === null) return "Клуб навсегда";
  // A plan paid once is a term. A renewing one is a term that comes again.
  if (!recurringClub(sale.parts) && sale.clubExpiry)
    return "Клуб до " + membershipDate(sale.clubExpiry);
  return "Клуб на " + clubTerm(club.months).toLowerCase();
}
// The order beside the form: what it is and how much. On a phone it sits between sign-in and payment.
// A line leads to what the reader can open already. Before the payment the door is closed.
function saleCard(
  sale: Sale,
  cabinet: Cabinet | null,
  {
    open,
    hidePeriod,
    details = "",
  }: {
    open?: boolean | undefined;
    hidePeriod?: boolean;
    details?: string;
  } = {},
) {
  const club = clubPart(sale.parts);
  const line = (p: Part) => {
    const text = `<span class="rt"><span class="rtitle">${h(p.title)}</span><span class="rsub">${partKind(p)} · ${partTerm(p).toLowerCase()}</span></span>`;
    return (open ?? cabinet?.courses.some((c) => c.id === p.id))
      ? `<a class="row" href="${partRoute(p)}">${text}${icon("chevron", 18, { cls: "mutc" })}</a>`
      : `<div class="row">${text}</div>`;
  };
  const contents =
    !club && !sameTerm(sale.parts)
      ? `<div class="rows">${sale.parts.map(line).join("")}</div>`
      : "";
  const every =
    !hidePeriod && club?.months && !club.discount && recurringClub(sale.parts)
      ? " " + perPeriod[club.months]
      : "";
  const mark = club
    ? crown
    : `<span class="pcov">${cover(sale, cabinet)}</span>`;
  return `<aside class="paya" aria-label="Заказ">${mark}<span class="rt"><b>${h(club ? clubName(sale) : sale.title)}</b>${club ? "" : `<span>${saleSummary(sale)}</span>`}</span><strong>${price(sale.amount)}${every}</strong>${contents}${details}</aside>`;
}
interface Checkout {
  title: string;
  cabinet: Cabinet | null;
  back: { label: string; route: string };
  main: string;
  aside?: string;
  entryFirst?: boolean;
  scripts?: string[];
}
// One card with one matter. The order stands beside it only while it helps.
function checkoutPage(page: Checkout) {
  // Follow the phone reading and tab order. The wide grid places the form on the left.
  const main = `<section class="paym">${page.main}</section>`;
  const aside = page.aside ?? "";
  return cabinetPage({
    title: page.title,
    cabinet: page.cabinet,
    screen: "solo",
    bars: backBar(page.back.label, page.back.route),
    body: `<div class="page cpage pay"><div class="paygrid${page.aside ? "" : " one"}">${page.entryFirst ? main + aside : aside + main}</div></div>`,
    scripts: page.scripts ?? scripts,
  });
}
function listPage(
  title: string,
  cabinet: Cabinet | null,
  body: string,
  profile = false,
) {
  // Only «Мои покупки» stands under the profile.
  return cabinetPage({
    title,
    cabinet,
    section: "home",
    profile,
    menu: profile && cabinet ? profileMenu("purchases") : [],
    bars:
      profile && hasSite(cabinet)
        ? backBar("Кабинет", "/account")
        : homeBar(cabinet),
    body: `<div class="page cpage narrow"><h1 class="h1">${title}</h1>${body}</div>`,
  });
}

/** The same term paid once by a foreign card, when the plan on the page takes none. */
interface ForeignWay {
  href: string;
  amount: number;
}
interface Ways {
  /** The buyer came here for a foreign card. */
  foreign?: boolean;
  elsewhere?: ForeignWay | undefined;
}
const foreignCard = "Карта зарубежного банка";
const foreignBrands = "Visa, Mastercard";
const way = (title: string, text: string) =>
  `<span><b>${title}</b>${text ? `<small>${text}</small>` : ""}</span>`;
// A saved card is charged later, so a plan with renewal is not paid through the SBP.
function wayText(o: Payable, method: Method) {
  const recurring = recurringClub(o.parts);
  if (method === "test") return way("Тестовая разовая оплата", "");
  if (method === "tbank")
    return recurring
      ? way("Карта российского банка", "С автопродлением")
      : way("Карта российского банка или СБП", "");
  const once = clubPart(o.parts)?.months ? " Разово, без автопродления." : "";
  return way(
    foreignCard,
    `${foreignBrands}.${once} Сумму в валюте карты покажет страница оплаты.`,
  );
}
function payWays(o: Payable, { foreign, elsewhere }: Ways) {
  const [only] = o.methods;
  if (!only && !elsewhere) return "";
  // One Russian way needs no choice.
  if (o.methods.length === 1 && only !== "prodamus" && !elsewhere)
    return `<input type="hidden" name="method" value="${only}">`;
  const chosen = foreign && o.methods.includes("prodamus") ? "prodamus" : only;
  const here = o.methods.map(
    (m) =>
      `<label class="pway"><input type="radio" name="method" value="${m}"${m === chosen ? " checked" : ""}>${wayText(o, m)}</label>`,
  );
  const other = elsewhere
    ? `<a class="pway" href="${h(elsewhere.href)}"><span class="pdot"></span>${way(foreignCard, `${foreignBrands}. Разово за ${price(elsewhere.amount)}, без автопродления.`)}</a>`
    : "";
  return `<fieldset class="pways"><legend class="flab">Чем платишь</legend>${here.join("")}${other}</fieldset>`;
}
type Payable = Pick<
  OrderView,
  | "amount"
  | "parts"
  | "methods"
  | "nextDate"
  | "nextAmount"
  | "purchaseQuote"
  | "id"
  | "offer"
  | "existingCourses"
  | "lifetimePurchase"
>;
const memberMark = (o: Pick<Payable, "lifetimePurchase">) =>
  o.lifetimePurchase
    ? '<input type="hidden" name="lifetimePurchase" value="true">'
    : "";
const lifetimeNote =
  '<p class="fine">Разовая оплата. Доступ без ограничения срока и без автоматических списаний.</p>';
// Said before the bank: its page does not tell a single payment from the first of many.
const onceNote = (amount: number) =>
  `Спишем ${price(amount)} один раз, автопродление не включится.`;
function clubDescription(
  o: Payable,
  view?: ClubPresentation,
  /** The same term costs less at first, but only with the renewal. */
  discountWithRenewal = false,
) {
  const club = clubPart(o.parts);
  const recurring = recurringClub(o.parts);
  const foreign = o.methods.includes("prodamus");
  const once = more("once-more", "Разовая оплата", [
    "<p>Продлить клуб можно до конца оплаченного срока, даже если набор закрыт. После него действуют правила для новых участников.</p>",
    "<p>Если автопродление клуба уже включено, после подтверждения оплаты оно отключится. Уже отправленный платёж будет учтён по результату банка.</p>",
    foreign
      ? `<p>Пока открыта неоплаченная ссылка для зарубежной карты, автосписание ждёт её результата, но не дольше ${foreignLinkWait}.</p>`
      : "",
  ]);
  const switching =
    club?.months === null
      ? lifetimeNote
      : club && view && !recurring
        ? `<p class="fine">${onceNote(o.amount)} ${once.button}</p>${view.expires ? `<p class="fine" data-manual-renewal>Клуб до ${membershipDate(view.expires)}. Напомним за 3 дня, продлить можно в «Подписке» по цене на день оплаты.${discountWithRenewal ? " Скидка первых платежей действует только с автопродлением." : ""}</p>` : ""}${once.text}`
        : "";
  return (
    (club?.discount && !view?.calendar
      ? `<p class="fine">${discountTerms(club, o.amount)}</p>`
      : "") + switching
  );
}
// An order repeats the description here. On an offer it already sits beside the price.
function terms(
  o: Payable,
  view?: ClubPresentation,
  description = "",
  ways: Ways = {},
) {
  const club = clubPart(o.parts);
  const q = o.purchaseQuote;
  const purchase = q
    ? purchaseComponents(o.parts) +
      purchaseSummary(q) +
      `<label class="pcons"><input type="checkbox" required name="purchaseAcceptance" value="${q.token}"><span>${h(q.label)}</span></label>`
    : "";
  // A purchase for good has already said it above the form.
  const existing =
    (o.lifetimePurchase ? undefined : o.existingCourses)
      ?.map(({ id, basis }) => {
        const course = o.parts.find(
          (p) => p.kind === "course" && p.id.toLowerCase() === id,
        );
        const term = {
          lifetime: "навсегда",
          direct: "по отдельному праву",
          club: "по клубу",
        }[basis];
        return course
          ? `<p>«${h(course.title)}» уже доступен ${term}.</p>`
          : "";
      })
      .join("") ?? "";
  return (
    existing +
    memberMark(o) +
    payWays(o, ways) +
    description +
    purchase +
    (view ? agreementForm(view) : club ? clubDocumentLink() : "")
  );
}
const payButton = (label: string) =>
  `<button class="v4" type="submit"><span class="pspin" aria-hidden="true" hidden></span><span data-label>${label}</span></button>`;

function renewalChange(
  reason: NonNullable<Offer["renewalBlocked"]>,
  paymentOrder?: string,
) {
  if (reason === "pending" && paymentOrder)
    return `<p class="lead">У тебя уже есть неоплаченный заказ клуба. Открой его, второй не нужен.</p><a class="btn btn-acc" href="/orders/${paymentOrder}">К неоплаченному заказу</a>`;
  if (reason === "reconciling" && paymentOrder)
    return `<p class="lead">${renewalMessages.reconciling}. Дождись результата, прежде чем оплачивать клуб ещё раз.</p><a class="btn btn-acc" href="/orders/${paymentOrder}">Проверить статус заказа</a>`;
  if (reason === "lifetime")
    return '<p class="lead">Тебе уже назначен бессрочный доступ в клуб. Автопродление не требуется.</p><a class="btn btn-acc" href="/">Перейти в клуб</a>';
  const message = {
    active:
      "Сначала отключи прежнее автопродление в клубе. Оплаченный срок сохранится. Затем выбери новый тариф и подтверди его условия.",
    pending: `${renewalMessages.pending}. Продолжи оплату прежнего заказа или отключи автопродление в клубе.`,
    binding_missing: `${renewalMessages.binding_missing}. Для смены тарифа отключи прежнее автопродление в клубе.`,
    reconciling: `${renewalMessages.reconciling}. Дождись результата, прежде чем оформлять новое автопродление.`,
  }[reason];
  return `<p class="lead">${message}</p><a class="btn btn-acc" href="/club#renewal-name">${reason === "reconciling" ? "Проверить статус в клубе" : "Управлять автопродлением"}</a>`;
}
function pausedEnrollment(o: Offer, guestDestination?: string) {
  if (
    !o.enrollment ||
    o.enrollment.mode === "open" ||
    o.renewalBlocked === "lifetime"
  )
    return "";
  const pending =
    o.renewalBlocked === "pending" && !o.paymentOrder
      ? `<p class="lead">${renewalMessages.pending}.</p>`
      : o.renewalBlocked === "reconciling" || o.renewalBlocked === "pending"
        ? renewalChange(o.renewalBlocked, o.paymentOrder)
        : "";
  return pending + enrollmentNotice(o.enrollment, guestDestination);
}
// A personal link that takes no payment from this person. Whose place it is stays unsaid.
const closedLinks: Record<
  Exclude<LinkStatus["state"], "open">,
  { title: string; text: string; own?: { title: string; text: string } }
> = {
  busy: {
    title: "По ссылке уже идёт оплата",
    text: "Если она не пройдёт, ссылка снова заработает. Загляни позже.",
    own: { title: "Твоя оплата уже идёт", text: "Продолжи её в своём заказе." },
  },
  used: {
    title: "Ссылка уже использована",
    text: "Купить по ней больше нельзя. Новую может дать автор.",
    own: { title: "Ссылка уже оплачена", text: "Покупка в твоём кабинете." },
  },
  expired: {
    title: "Срок ссылки закончился",
    text: "Купить по ней больше нельзя. Новую может дать автор.",
  },
  disabled: {
    title: "Ссылка отключена",
    text: "Купить по ней больше нельзя. Новую может дать автор.",
  },
  sign_in: {
    title: "Войди, чтобы открыть предложение",
    text: "Автор выдал эту ссылку одному человеку.",
  },
  other_account: {
    title: "Ссылка не для этого кабинета",
    text: "Автор выдал её другому человеку. Если она твоя, войди в другой кабинет или напиши автору.",
    own: { title: "По ссылке есть твой заказ", text: "Он остался в кабинете." },
  },
};
function linkNotice(link: LinkStatus, heading: "h1" | "h2", signIn?: string) {
  if (link.state === "open") return "";
  const closed = closedLinks[link.state];
  const { title, text } = (link.order && closed.own) || closed;
  const action = link.order
    ? `<a class="btn btn-acc" href="/orders/${link.order}">Открыть заказ</a>`
    : signIn
      ? `<a class="btn btn-acc" href="${h(signIn)}">Войти в кабинет</a>`
      : "";
  return `<${heading} class="${heading}">${title}</${heading}><p class="lead">${text}</p>${action}`;
}
function closedLinkPage(
  link: LinkStatus,
  cabinet: Cabinet | null,
  signIn: string,
) {
  const { title, text } = closedLinks.sign_in;
  const guest = !cabinet && link.state === "sign_in";
  return checkoutPage({
    title: "Ссылка на покупку",
    cabinet,
    back: homePlace(cabinet),
    main: guest
      ? entryHere(title, text)
      : linkNotice(link, "h1", cabinet ? undefined : signIn),
    ...(guest ? { scripts: entryScripts } : {}),
  });
}
// A guest signs in on the page of the offer itself. The same page then takes the payment.
function entryHere(title: string, text: string, chosen = "", details = "") {
  return `<div class="entry-here">${entryScreens({ title, intro: `${text ? `<p class="lead">${text}</p>` : ""}${chosen}`, details })}</div>`;
}
function guestDetails(o: Offer) {
  if (clubPart(o.parts)) return "";
  const q = o.purchaseQuote;
  return q ? purchaseSummary(q) : offerTerms();
}
// The cashier sends the receipt here. An address of the cabinet is offered, another may be given.
function receiptField(email: string | null) {
  return `<label class="field"><span class="flab">Почта для чека</span><input class="inp payinp" name="receiptContact" type="email" inputmode="email" autocapitalize="off" spellcheck="false" autocomplete="email" placeholder="name@example.com" maxlength="254" required value="${h(email ?? "")}"></label>`;
}
// Rights and prices stay as they are: the page only says it before the money.
function freeClubNotice(free: FreeClub) {
  const known = free.state === "place";
  const text = [
    known
      ? "Участникам на дату переезда он положен бесплатно и навсегда."
      : "Участникам закрытых групп клуба и курса на дату переезда он положен бесплатно и навсегда.",
    free.waits === "renewal" ? "Сначала отключи автопродление." : "",
    free.waits === "payment"
      ? "Начатую оплату клуба не завершай: место ждёт, пока она закроется."
      : "",
    free.waits
      ? "Потом открой бота и нажми «Начать»:"
      : free.linked
        ? "Открой бота и нажми «Начать»:"
        : "Подключи Telegram:",
    known ? "доступ откроется сам." : "если ты в списке, доступ откроется сам.",
  ];
  const action = free.linked
    ? `<a class="btn ${known ? "btn-acc" : "btn-sec"}" href="${h(free.bot)}" target="_blank" rel="noopener">${known ? "Получить клуб в боте" : "Проверить в боте"}</a>`
    : `<a class="btn btn-sec" href="${connectTelegramRoute}">Подключить Telegram</a>`;
  return `<section class="card enrollment-card" data-free-club="${free.state}"><h2 class="h2">${known ? "Клуб уже твой, платить не нужно" : "Проверь до оплаты: клуб может быть уже твоим"}</h2><p class="lead">${text.filter(Boolean).join(" ")}</p>${action}</section>`;
}
// A plan paid once can be bought beside the begun one: the buyer should know it is another purchase.
// Only a payment that can still be made there: the server may hold it because of this very order.
const begunNotice = (begun?: OrderView) =>
  begun && returnsToBank(begun)
    ? `<p class="lead">Уже начата оплата «${h(orderTitle(begun))}» за ${price(begun.amount)}. Здесь – отдельная покупка. <a class="link" href="/orders/${begun.id}">Вернуться к начатой</a></p>`
    : "";
export function offerPage(
  o: Offer,
  clubOffers: Offer[],
  cabinet: Cabinet | null,
  source: string | null,
  view?: ClubPresentation,
  free?: FreeClub,
  begun?: OrderView,
  foreign = false,
) {
  const tag = sourceTag.safeParse(source);
  const suffix = tag.success ? "?source=" + tag.data : "";
  // Whoever pays by a foreign card keeps that choice on every plan that takes it.
  const toForeign = (offer: string) =>
    `/offers/${offer}${suffix}${suffix ? "&" : "?"}pay=foreign`;
  const club = clubPart(o.parts);
  const termOffers = clubOffers.filter(
    (other) =>
      other.id !== o.id && clubPart(other.parts)?.months === club?.months,
  );
  const paidOnce = o.methods.includes("prodamus")
    ? undefined
    : termOffers.find((other) => other.methods.includes("prodamus"));
  const ways: Ways = {
    foreign,
    elsewhere: paidOnce && {
      href: toForeign(paidOnce.id),
      amount: paidOnce.amount,
    },
  };
  const discountWithRenewal = termOffers.some(
    (other) => recurringClub(other.parts) && clubPart(other.parts)?.discount,
  );
  const paused = pausedEnrollment(
    o,
    cabinet ? undefined : "/offers/" + o.id + suffix,
  );
  if (paused) {
    return checkoutPage({
      title: "Клуб",
      cabinet,
      back: { label: "Подписка", route: "/club" },
      main: `<h1 class="h1">Участие в клубе</h1>${paused}`,
    });
  }
  const courses = coursesIn(o);
  const title = o.restoration
    ? "Восстановить подписку"
    : club
      ? isMember(cabinet)
        ? "Продлить клуб"
        : "Вступить в клуб"
      : courses.length === 1
        ? "Купить курс"
        : "Оформление заказа";
  const heading = o.restoration ? title : "Оплата";
  const periods =
    club && clubOffers.length > 1
      ? `<div class="pper">${clubOffers.map((t) => `<a class="pperb${t.id === o.id ? " on" : ""}" href="${foreign && t.methods.includes("prodamus") ? h(toForeign(t.id)) : `/offers/${t.id}${suffix}`}"${t.id === o.id ? ' aria-current="true"' : ""}><span class="pdot"></span><b>${clubTerm(clubPart(t.parts)!.months)}${clubOffers.some((other) => other.id !== t.id && clubPart(other.parts)?.months === clubPart(t.parts)?.months) ? (recurringClub(t.parts) ? " · Автопродление" : " · Разово") : ""}</b><span>${price(t.amount)}</span></a>`).join("")}</div>`
      : "";
  const other = o.renewalBlocked ? "" : begunNotice(begun);
  const warning = other + (free && cabinet && club ? freeClubNotice(free) : "");
  const course = courses[0];
  // Only an account has a renewal that stands in the way.
  const guest = !cabinet && !o.renewalBlocked;
  const details =
    club && (guest || view)
      ? `<div class="club-summary">${clubDescription(o, view, discountWithRenewal)}${clubDocumentLink(view?.edition)}</div>`
      : "";
  return checkoutPage({
    title,
    cabinet,
    back: club
      ? { label: "Подписка", route: "/club" }
      : course && cabinet?.courses.some((c) => c.id === course.id)
        ? { label: course.title, route: partRoute(course) }
        : { label: "Предложения", route: "/offers" },
    main: guest
      ? entryHere(
          "Вход",
          o.methods.length
            ? ""
            : "Способы оплаты пока недоступны. Войди, чтобы проверить доступ",
          periods,
          guestDetails(o),
        )
      : o.renewalBlocked
        ? `<div class="pform"><h1 class="h1">${!o.paymentOrder ? "Сменить тариф" : o.renewalBlocked === "pending" ? "Оплата уже начата" : "Проверяем оплату клуба"}</h1>${warning}${periods}${renewalChange(o.renewalBlocked, o.paymentOrder)}</div>`
        : `<form class="pform" data-offer="${o.id}"${o.restoration ? ` data-restore="${o.restoration.parent}"` : ""} novalidate><h1 class="h1">${heading}</h1>${o.restoration ? `<p class="lead">Прежние условия действуют ${restoreUntil(o.restoration.until)}. Новый период начнётся после оплаты.</p>` : ""}${warning}${periods}${receiptField(cabinet?.email ?? null)}${
            o.methods.length
              ? club && !view
                ? noDocument
                : `${terms(o, view, "", ways)}<span class="ferr" role="alert" data-error hidden></span>${payButton(`Оплатить ${price(o.amount)}`)}${club || courses.length ? "" : offerTerms()}`
              : payWays(o, ways) ||
                '<p class="empty">Способы оплаты пока недоступны.</p>'
          }</form>`,
    aside: saleCard(o, cabinet, { details }),
    entryFirst: guest && !!club,
    ...(guest ? { scripts: entryScripts } : {}),
  });
}
// Everything an order opens, each with its own place.
function contents(
  parts: Part[],
  term = (part: Part) => partTerm(part).toLowerCase(),
) {
  return `<div class="rows">${parts
    .filter((p) => p.kind !== "club")
    .map(
      (p) =>
        `<a class="row" href="${partRoute(p)}"><span class="rt"><span class="rtitle">${h(p.title)}</span><span class="rsub">${partKind(p)} · ${term(p)}</span></span>${icon("chevron", 18, { cls: "mutc" })}</a>`,
    )
    .join("")}</div>`;
}

const receiptNames = {
  pending: "Чек формируется",
  issued: "Чек готов",
  unavailable: "Чек пока недоступен",
};
// The bank form is open, so nothing is asked again. The server compares its terms once more
// and says when the payment can only go on without the automatic charges.
const returnsToBank = (o: OrderView) =>
  o.state === "awaiting" &&
  !!o.formOpen &&
  o.formState !== "stale" &&
  o.methods.includes(o.formOpen);
function orderNotes(o: OrderView, short: boolean) {
  return [
    ...(o.acceptedTerms ?? []).map(
      (q) =>
        `<details class="purchase-terms"><summary>Принятие оферты · редакция ${q.edition}</summary><p>${longDate(q.acceptedAt, true)} · ${h(q.label)}</p>${purchaseSummary(q)}</details>`,
    ),
    coursesIn(o).length && !o.acceptedTerms?.length
      ? '<p class="fine">Сведения о принятии оферты не сохранены.</p>'
      : "",
    o.receipt ? `<p class="fine">${receiptNames[o.receipt]}</p>` : "",
    short ? "" : `<p class="fine">Заказ ${o.id}</p>`,
  ].join("");
}
interface Status {
  ring: string;
  mark: string;
  title: string;
  text?: string;
  actions?: string;
}
const ringIcon = (name: string) =>
  icon(name, 32, name === "cross" ? { style: "stroke-width: 2.4" } : {});
const doneRing = `<span class="pring okr">${icon("okay", 32, { style: "stroke-width: 2.4" })}</span>`;
function statusView(s: Status, name = "", hidden = false) {
  return `<div class="pstat" role="status" aria-live="polite"${name ? ` data-payment-view="${name}"` : ""}${hidden ? " hidden" : ""}><span class="pring ${s.ring}">${s.mark}</span><h1 class="h1">${s.title}</h1>${s.text ? `<p class="psub">${s.text}</p>` : ""}${s.actions ?? ""}</div>`;
}
function payAgain(o: OrderView, label: string, view?: ClubPresentation) {
  if (o.link) return linkNotice(o.link, "h2");
  if (o.saleClosed) return '<p class="empty">Предложение снято с продажи.</p>';
  return (
    (o.freeClub ? freeClubNotice(o.freeClub) : "") + payment(o, label, view)
  );
}
function payment(o: OrderView, label: string, view?: ClubPresentation) {
  const paused = pausedEnrollment(o);
  if (paused) return paused;
  if (o.renewalBlocked) return renewalChange(o.renewalBlocked, o.paymentOrder);
  if (!o.methods.length)
    return '<p class="empty">Способы оплаты пока недоступны.</p>';
  const resumed = returnsToBank(o);
  const once = resumed && o.formState === "once";
  const club = clubPart(o.parts);
  if (club && !view && !resumed) return noDocument;
  const single =
    once ||
    (resumed && club && club.months !== null && !recurringClub(o.parts));
  const charge =
    single ||
    !resumed ||
    !recurringClub(o.parts) ||
    !o.nextAmount ||
    !o.nextDate
      ? ""
      : `<p class="psub">${nextCharge(o.nextAmount, o.clubExpiry ?? o.nextDate, club?.discount ? 1 : (club?.months ?? 1))}. Автопродление можно отключить после оплаты.</p>`;
  const choices = resumed
    ? `<input type="hidden" name="method" value="${o.formOpen}">${memberMark(o)}`
    : // A foreign link that ended unpaid is tried again with the same card.
      terms(o, view, clubDescription(o, view), {
        foreign: o.formEnd === "lapsed" || o.formEnd === "unsent",
      });
  const link =
    resumed && o.formOpen === "prodamus"
      ? '<p class="psub">Ссылка для зарубежной карты действует сутки с начала оплаты. Чтобы раньше заплатить по-другому, напиши в поддержку.</p>'
      : "";
  return `${link}${single ? `<p class="psub">${onceNote(o.amount)}</p>` : charge}<form data-order="${o.id}"${resumed ? " data-resume" : ""}${once ? " data-once" : ""} class="pagain" novalidate>${choices}<span class="ferr" role="alert" data-error hidden></span><button class="btn btn-acc" type="submit"><span class="pspin" aria-hidden="true" hidden></span><span data-label>${label}</span></button></form>${once ? startAnew(o, "btn-line") : ""}${o.offer && !o.editLocked ? `<a class="link" href="/offers/${o.offer}${o.restoration ? "?restore=" + o.restoration.parent : ""}#order-${o.id}">Изменить заказ</a>` : ""}`;
}
// Two forms of one order could both be paid, so the old one is closed before the terms are shown.
const startAnew = (o: OrderView, cls: string) =>
  o.closable
    ? `<p class="psub">${o.formState === "once" ? "Нужно автопродление? Закроем" : "Закроем"} начатую оплату без списания и покажем условия.</p><form data-close-form="${o.id}" class="pagain" novalidate><span class="ferr" role="alert" data-error hidden></span><button class="btn ${cls}" type="submit"><span class="pspin" aria-hidden="true" hidden></span><span data-label>${recurringClub(o.parts) ? "Оформить с автопродлением" : "Оформить заново"}</span></button></form>`
    : "";
const homeButton = (cls = "btn-line") =>
  `<a class="btn ${cls}" href="/">На Главную</a>`;
function unfinishedOrder(
  o: OrderView,
  cabinet: Cabinet | null,
  returning: boolean,
  actions: string,
  termsChanged = false,
  view?: ClubPresentation,
  /** Another club payment that the buyer has begun. */
  begun?: OrderView,
) {
  const watched = ["awaiting", "unknown", "paid"].includes(o.state);
  const paused =
    o.state === "awaiting" &&
    !o.automatic &&
    // A form already opened at the bank can still be paid.
    (o.link && !o.editLocked ? linkNotice(o.link, "h2") : pausedEnrollment(o));
  const resumed = returnsToBank(o);
  // The form cannot be paid by its terms any more: another edition, or the plan left the sale.
  const stale =
    o.formState === "stale" || (!!o.formOpen && !!o.saleClosed && !o.link);
  // Why the form that is still open at the bank cannot be paid here.
  const closing =
    o.state !== "awaiting" || !o.formOpen
      ? ""
      : paused
        ? "Начатая оплата закроется сама."
        : o.saleClosed && !o.link
          ? "Предложение снято с продажи, начатая оплата закроется сама."
          : stale && o.closable
            ? "Начатую оплату по прежним условиям не продолжить."
            : stale && (o.link || !o.methods.length)
              ? "Условия изменились после начала оплаты, она закроется сама."
              : stale
                ? "Условия изменились после начала оплаты. Когда банк закроет прежнюю форму, здесь можно будет оплатить заново."
                : "";
  // The first request to the bank got no address back. A second one waits for the answer.
  const unanswered =
    !!o.editLocked && !o.formOpen && recurringClub(o.parts) && !o.saleClosed;
  const waitingForBank =
    o.state === "awaiting" &&
    !paused &&
    (!resumed || stale) &&
    o.editLocked &&
    !o.renewalBlocked &&
    !o.automatic &&
    // Neither can be paid again here: the link is closed or the club has no terms to show.
    (!!o.link || stale || unanswered || (!!clubPart(o.parts) && !view));
  const path = `/orders/${o.id}?return=payment`;
  const check = (link: string) =>
    watched
      ? `<a class="${link}" href="${path}" data-payment-order="${o.id}" data-payment-state="${o.state}"${waitingForBank ? "" : " hidden"}>Проверить статус</a>`
      : "";
  // One thing to do needs no more words. Where it is missing or can fail, support helps.
  const payable =
    o.state === "awaiting" &&
    !paused &&
    !waitingForBank &&
    !o.automatic &&
    !o.renewalBlocked &&
    !o.link &&
    (!clubPart(o.parts) || !!view || resumed) &&
    o.methods.length > 0 &&
    // Only support can close a link for a foreign card before its time.
    o.formOpen !== "prodamus";
  const notes =
    (termsChanged && !waitingForBank
      ? '<p role="status">Условия заказа обновились. Проверь их перед оплатой.</p>'
      : "") +
    (o.paid ? orderNotes(o, returning) : "") +
    (payable ? "" : buyerSupportLink());
  const payableAnew =
    !o.saleClosed &&
    !o.link &&
    !o.renewalBlocked &&
    !pausedEnrollment(o) &&
    (!clubPart(o.parts) || !!view) &&
    o.methods.length > 0;
  const other =
    clubPart(o.parts) &&
    !o.automatic &&
    !o.renewalBlocked &&
    (resumed || payableAnew)
      ? begunNotice(begun)
      : "";
  // The confirmation comes a moment after the bank brings the buyer back.
  const arriving = returning && resumed && !paused;
  const views = {
    awaiting: () =>
      (arriving
        ? statusView(
            {
              ring: "spin",
              mark: ringIcon("bank"),
              title: "Проверяем оплату",
            },
            "state",
          )
        : "") +
      statusView(
        {
          ring: "mutr",
          mark: ringIcon("card"),
          title: closing
            ? o.closable
              ? "Условия изменились"
              : "Заказ закрывается"
            : waitingForBank
              ? "Ждём ответ банка"
              : resumed
                ? "Оплата не завершена"
                : "Заказ не оплачен",
          actions:
            (closing
              ? `<p class="psub">${closing} Если деньги уже списаны, доступ откроется сам.</p>${paused || startAnew(o, "btn-acc")}`
              : waitingForBank
                ? `<p class="psub">Оплата уже начата. ${o.link ? "Если деньги списаны, доступ откроется сам." : "Проверь статус заказа перед новой попыткой."}</p>`
                : paused ||
                  (o.automatic
                    ? '<a class="btn btn-acc" href="/club">Выбрать тариф клуба</a>'
                    : other +
                      payAgain(
                        o,
                        resumed ? "Продолжить оплату" : "Перейти к оплате",
                        view,
                      ))) +
            check("link") +
            notes,
        },
        arriving ? "slow" : "state",
        arriving,
      ),
    unknown: () =>
      statusView(
        {
          ring: "spin",
          mark: ringIcon("bank"),
          title: "Проверяем оплату",
          actions: check("link") + notes,
        },
        "state",
      ) +
      statusView(
        {
          ring: "mutr",
          mark: ringIcon("bank"),
          ...(o.formOpen === "prodamus"
            ? {
                title: "Уточняем оплату",
                text: "Если деньги списаны, не плати второй раз. Если через несколько часов здесь ничего не изменится, напиши в поддержку.",
              }
            : {
                title: "Банк ещё не ответил",
                text: "Платить второй раз не нужно. Результат появится здесь.",
              }),
          actions: `<a class="btn btn-line" href="${path}">Проверить ещё раз</a>${notes}`,
        },
        "slow",
        true,
      ),
    paid: () =>
      statusView(
        {
          ring: "spin",
          mark: ringIcon("bank"),
          title: "Оплачено",
          text: "Открываем доступ",
          actions: check("link") + notes,
        },
        "state",
      ) +
      statusView(
        {
          ring: "mutr",
          mark: ringIcon("bank"),
          title: "Оплачено",
          text: cabinet?.email
            ? "Открываем доступ. Напишем на " + h(cabinet.email)
            : "Открываем доступ",
          actions: homeButton() + notes,
        },
        "slow",
        true,
      ),
    failed: () =>
      statusView({
        ring: o.formEnd ? "mutr" : "bad",
        mark: ringIcon(o.formEnd ? "card" : "cross"),
        title: o.formEnd ? "Заказ не оплачен" : orderState(o),
        text: o.formEnd
          ? {
              closed: "Прежняя форма банка закрыта, деньги не списаны.",
              returned:
                "Прошлый платёж банк вернул. Срок зачисления зависит от банка карты.",
              lapsed:
                "Ссылка на оплату больше не действует. Если деньги списаны и не возвращены, не плати второй раз: напиши в поддержку.",
              unsent:
                "Страница оплаты не открылась, деньги не списаны. Попробуй ещё раз.",
            }[o.formEnd]
          : o.expired
            ? "Деньги не списаны." +
              (payableAnew ? " Оплату можно оформить заново." : "")
            : "Банк отклонил платёж",
        actions:
          (o.automatic
            ? '<a class="btn btn-acc" href="/club">Выбрать тариф клуба</a>'
            : other +
              payAgain(
                o,
                o.formEnd
                  ? "Перейти к оплате"
                  : o.expired
                    ? "Оплатить заново"
                    : "Попробовать ещё раз",
                view,
              )) + notes,
      }),
    refunded: () =>
      statusView({
        ring: "mutr",
        mark: ringIcon("card"),
        title: "Возврат подтверждён",
        text: "Доступ по этому заказу закрыт",
        actions: homeButton(),
      }) + orderDetails(o, actions),
  };
  const offline = watched
    ? statusView(
        {
          ring: "mutr",
          mark: ringIcon("offline"),
          title: "Нет связи",
          text: "Статус обновится сам",
        },
        "offline",
        true,
      )
    : "";
  const displayed = o.state === "issued" ? "" : views[o.state]();
  return checkoutPage({
    title: returning ? "Статус оплаты" : "Заказ",
    cabinet,
    back: { label: "Мои покупки", route: "/orders" },
    main: displayed + offline + (o.state === "refunded" ? "" : actions),
    aside: saleCard(o, cabinet, {
      open: o.state === "refunded" ? false : o.issued || undefined,
      hidePeriod: !!o.paid || o.formState === "once",
    }),
  });
}
// Everything about a paid order itself stays closed for the day it is needed. Help stays in sight.
const orderDetails = (o: OrderView, actions: string) =>
  `<details class="order-details"><summary>Детали заказа</summary><div><p class="fine">Оплачено ${price(o.amount)}</p>${o.state !== "refunded" && coursesIn(o).length === 1 ? contents(coursesIn(o)) : ""}${orderNotes(o, false)}${actions}</div></details>${help()}`;
function help() {
  const support = buyerSupportLink();
  return support ? `<p class="order-help">${support}</p>` : "";
}
async function paidSubscription(cookie: string) {
  const reply = await fetch(
    new URL("/api/v1/commerce/subscription?paid=1", process.env.API_URL),
    {
      headers: { cookie, ...extendedClubPlans },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    },
  );
  return reply.ok ? subscriptionView.parse(await reply.json()) : null;
}
/** Whether the charges the buyer agreed to have begun, and why when they have not. */
export function renewalOutcome(
  sub: NonNullable<z.infer<typeof subscriptionView>>,
) {
  const off = "Новых списаний не будет, оплаченный срок сохранится.";
  const text = sub.reconciling
    ? renewalMessages.reconciling
    : sub.state === "active"
      ? sub.foreignOrder
        ? `Автопродление включено. ${foreignLinkHold}`
        : sub.next_due
          ? `Автопродление включено. ${nextCharge(sub.amount, sub.next_due, sub.discounted_remaining ? 1 : sub.months)}.`
          : ""
      : sub.state === "binding_missing"
        ? `${renewalMessages.binding_missing}. Пока её нет, автопродление не работает и списаний не будет.`
        : sub.prohibited
          ? `Автопродление выключено: карта отвязана, списания с неё запрещены. ${off}`
          : sub.dateMoved
            ? `Автопродление не включилось: ${renewalMessages.dateMoved}. ${off}`
            : sub.state === "cancelled"
              ? `Автопродление выключено. ${off}`
              : "";
  return text
    ? `<p class="psub" data-renewal-outcome>${text}${sub.state === "cancelled" ? ' <a class="link" href="/club">Подписка</a>' : ""}</p>`
    : "";
}
// A new member sees one next step.
export function welcomePage(
  o: OrderView,
  cabinet: Cabinet | null,
  navigation: boolean,
  actions: string,
  renewal = "",
) {
  const expires = cabinet?.club.expires;
  const term = cabinet?.club.lifetime
    ? "Доступ бессрочный"
    : expires
      ? "Доступ до " + membershipDate(expires)
      : "";
  return checkoutPage({
    title: "Ты в клубе",
    cabinet,
    back: { label: "Мои покупки", route: "/orders" },
    main: `<div class="pstat">${doneRing}<h1 class="h1">Ты в клубе</h1>${term ? `<p class="psub">${term}</p>` : ""}${renewal}<a class="v4" href="${navigation ? "/club/navigation" : "/"}">Начать</a></div>${orderDetails(o, actions)}`,
    aside: saleCard(o, cabinet, { hidePeriod: true }),
  });
}
async function issuedOrder(
  o: OrderView,
  cabinet: Cabinet | null,
  cookie: string,
  actions: string,
) {
  const club = clubPart(o.parts);
  const courses = coursesIn(o);
  const course = courses.length === 1 ? courses[0] : undefined;
  const own = cabinet?.courses.find((c) => c.id === course?.id);
  const resume = own?.progress?.resume;
  if (club) {
    const [guides, sub] = await Promise.all([
      readGuides(cookie).catch(() => []),
      paidSubscription(cookie).catch(() => null),
    ]);
    const navigation = guides.some((g) => g.kind === "navigation");
    // The answer is about one subscription, and it may belong to another order.
    const own =
      !o.automatic &&
      o.clubControls?.bindings.some((b) => b.parent === sub?.id);
    return welcomePage(
      o,
      cabinet,
      navigation,
      actions,
      own && sub ? renewalOutcome(sub) : "",
    );
  }
  const start =
    course && resume && own
      ? `<a class="pstart" href="${h(resume.route)}"><span class="pcov">${courseCover(own.cover)}<span class="pplay">${icon("play", 22)}</span></span><span class="pot"><span class="rt"><span class="mono">${progressOf(own).started ? "Продолжить" : "Урок 1"}</span><b>${h(resume.title)}</b></span>${icon("chevron", 18)}</span></a>`
      : "";
  const title = course
    ? "Курс твой"
    : courses.length
      ? "Курсы твои"
      : "Доступ открыт";
  const open =
    start || !course
      ? start
      : `<a class="v4" href="${partRoute(course)}">Открыть курс</a>`;
  // What the first step does not open: the group of the course or several purchases.
  const rest = o.parts.filter((p) => p !== course);
  return checkoutPage({
    title,
    cabinet,
    back: { label: "Мои покупки", route: "/orders" },
    main: `<div class="pstat">${doneRing}<h1 class="h1">${title}</h1>${open}</div>${rest.length ? contents(rest) : ""}${orderDetails(o, actions)}`,
  });
}
// What the person has now and what the purchase changes. The basis comes only with a personal
// link: ordinary offers sell for good to members of the club alone.
function openForNow(o: Offer | OrderView) {
  const basis = (part: Part) =>
    o.existingCourses?.find((c) => c.id === part.id.toLowerCase())?.basis ??
    "club";
  const courses = coursesIn(o);
  if (courses.length > 1)
    return `<p>Курсы уже открыты. После покупки все они и твой прогресс останутся у тебя навсегда.</p>${contents(
      courses,
      (part) =>
        ({
          lifetime: "открыт навсегда",
          direct: "открыт на срок",
          club: "открыт по клубу",
        })[basis(part)],
    )}`;
  return `<p>${
    courses[0] && basis(courses[0]) === "direct"
      ? "Курс уже открыт тебе на срок. После покупки курс и твой прогресс останутся доступны и после его окончания."
      : "Курс уже доступен по клубу. После отдельной покупки курс и твой прогресс останутся доступны и после окончания членства."
  }</p>
    <a class="btn btn-pri" href="/courses/${o.openCourse}?published=1">Открыть курс</a>`;
}
function memberCheckout(o: Offer | OrderView, cabinet: Cabinet | null) {
  const order = "state" in o;
  return checkoutPage({
    title: o.title,
    cabinet,
    back: order
      ? { label: "Мои покупки", route: "/orders" }
      : { label: "Предложения", route: "/offers" },
    main: `<div class="pform"><h1 class="h1">${h(o.title)}</h1>
    ${openForNow(o)}
    <details class="paymore"><summary class="link">Купить навсегда · ${price(o.amount)}</summary>
    ${order ? payAgain(o, "Оплатить") : `<form class="pform" data-offer="${o.id}" novalidate>${receiptField(cabinet?.email ?? null)}${terms(o)}<span class="ferr" role="alert" data-error hidden></span>${payButton("Оплатить")}</form>`}</details></div>`,
    aside: saleCard(o, cabinet),
  });
}
function ownedPage(o: Offer, cabinet: Cabinet | null, order = false) {
  const course = coursesIn(o).find((p) => p.id.toLowerCase() === o.openCourse);
  const multiple = !o.singleCourse && coursesIn(o).length > 1;
  return checkoutPage({
    title: "Уже доступно",
    cabinet,
    back: order
      ? { label: "Мои покупки", route: "/orders" }
      : { label: "Предложения", route: "/offers" },
    main:
      statusView({
        ring: "okr",
        mark: ringIcon("okay"),
        title: multiple ? "Курсы уже твои" : "Курс уже твой",
        text: o.groupSupport
          ? "По поводу доступа к группе обратись в личную поддержку."
          : "",
        actions:
          (course && !multiple
            ? `<a class="btn btn-pri" href="${partRoute(course)}">Открыть курс</a>`
            : "") + (o.groupSupport ? buyerSupportLink() : ""),
      }) + (multiple ? contents(coursesIn(o)) : ""),
  });
}
function ordersPage(orders: OrderView[], cabinet: Cabinet | null) {
  return cabinetPage({
    title: "Мои покупки",
    cabinet,
    section: "home",
    profile: true,
    menu: cabinet ? profileMenu("purchases") : [],
    bars:
      cabinet && hasSite(cabinet)
        ? backBar("Кабинет", "/account")
        : homeBar(cabinet),
    body: `<div class="page cpage narrow clubp"><h1 class="h1">Мои покупки</h1>${orders.length ? `<div class="rows" style="margin-top: 18px">${orders.map(paymentRow).join("")}</div>` : `<p class="lead">Покупок пока нет.</p>${isMember(cabinet) ? "" : '<a class="btn btn-acc" style="margin-top: 16px" href="/club">О подписке</a>'}`}</div>`,
  });
}
function offersPage(offers: Offer[], cabinet: Cabinet | null) {
  const cards = offers
    .map((o) => {
      const opened = o.openCourse
        ? o.groupSupport || (!o.singleCourse && coursesIn(o).length > 1)
          ? `/offers/${o.id}`
          : `/courses/${o.openCourse}?published=1`
        : "";
      if (o.enrollment && o.enrollment.mode !== "open")
        return `<a class="pord" href="/offers/${o.id}"><span class="pcov">${cover(o, cabinet)}</span><span class="pot"><span class="rt"><b>${h(o.title)}</b><span>${enrollmentLabels[o.enrollment.mode]}</span></span>${icon("chevron", 18, { cls: "mutc" })}</span></a>`;
      if (opened && o.lifetimePurchase)
        return `<div><a class="pord" href="${opened}"><span class="pcov">${cover(o, cabinet)}</span><span class="pot"><span class="rt"><b>${h(o.title)}</b><span>Открыть курс</span></span>${icon("chevron", 18, { cls: "mutc" })}</span></a><a class="link" href="/offers/${o.id}">Купить навсегда · ${price(o.amount)}</a></div>`;
      return `<a class="pord" href="${opened || "/offers/" + o.id}"><span class="pcov">${cover(o, cabinet)}</span><span class="pot"><span class="rt"><b>${h(o.title)}</b><span>${opened ? "Уже доступно" : saleSummary(o)}</span></span>${opened ? icon("chevron", 18, { cls: "mutc" }) : `<span class="ppr">${price(o.amount)}</span>`}</span></a>`;
    })
    .join("");
  return listPage(
    "Предложения",
    cabinet,
    cards
      ? `<div class="offers">${cards}</div>`
      : '<p class="empty">Доступных предложений пока нет.</p>',
  );
}

export async function serveCommerce(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  const signIn =
    "/account?returnTo=" +
    encodeURIComponent(commerceDestination(path + url.search) ?? path);
  res.setHeader("Cache-Control", "private, no-store");
  const callback =
    path === "/billing/tbank/notification" ||
    path === "/integrations/payments/test" ||
    path === "/integrations/payments/prodamus";
  const api = path.startsWith("/api/v1/commerce/");
  const get = (route: string) => {
    const endpoint = new URL("/api/v1/commerce/" + route, process.env.API_URL);
    endpoint.searchParams.set("enrollment", "1");
    return fetch(endpoint, {
      headers: { cookie: req.headers.cookie ?? "", ...extendedClubPlans },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  };
  if (api || callback) {
    const authorization =
      path === "/api/v1/commerce/club-terms" ||
      path === "/api/v1/commerce/course-sales" ||
      path === "/api/v1/commerce/club-enrollment" ||
      path === clubWindowsPath ||
      path === "/api/v1/commerce/club-sales" ||
      path === "/api/v1/commerce/tariffs" ||
      path === personalLinksPath ||
      path === personalLinksPath + "/disable" ||
      path === personalLinksPath + "/sources"
        ? req.headers.authorization
        : undefined;
    if (req.method !== "GET" && req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    let body: string | undefined;
    if (req.method === "POST") {
      if (callback) {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const b of req as AsyncIterable<Buffer>) {
          size += b.length;
          if (size > 65536) {
            res.writeHead(413).end();
            return;
          }
          chunks.push(b);
        }
        body = Buffer.concat(chunks).toString("utf8");
      } else {
        const read = authorization !== undefined ? readJsonBody : readPostBody;
        body = await read(req, res, commerceBodyBytes(path));
        if (body === undefined) return;
      }
    }
    const endpoint = new URL(path, process.env.API_URL);
    if (
      api &&
      req.method === "GET" &&
      url.searchParams.get("enrollment") === "1"
    )
      endpoint.searchParams.set("enrollment", "1");
    if (api && req.method === "GET" && url.searchParams.has("restore"))
      endpoint.searchParams.set(
        "restore",
        url.searchParams.get("restore") ?? "",
      );
    if (
      path === "/api/v1/commerce/subscription" &&
      req.method === "GET" &&
      url.searchParams.get("resume") === "1"
    )
      endpoint.searchParams.set("resume", "1");
    const plans = url.searchParams.get("plans");
    if (api && plans !== null) endpoint.searchParams.set("plans", plans);
    if (
      api &&
      req.method === "GET" &&
      (url.searchParams.get("agreements") === "1" ||
        req.headers["x-club-agreements"] === "1")
    )
      endpoint.searchParams.set("agreements", "1");
    const r = await fetch(endpoint, {
      method: req.method,
      headers: {
        "content-type": "application/json",
        ...(path === "/integrations/payments/prodamus"
          ? {
              "content-type": req.headers["content-type"] ?? "",
              sign: String(req.headers.sign ?? ""),
            }
          : {}),
        ...(callback
          ? {
              "x-payment-signature": String(
                req.headers["x-payment-signature"] ?? "",
              ),
            }
          : authorization !== undefined
            ? { authorization }
            : { cookie: req.headers.cookie ?? "" }),
      },
      ...(body === undefined ? {} : { body }),
      // A checkout may wait for its turn and then for the bank.
      signal: AbortSignal.timeout(body === undefined ? 10000 : 45000),
      redirect: "error",
    });
    const answer = await r.text();
    res
      .writeHead(r.status, {
        "content-type": callback ? "text/plain" : "application/json",
      })
      .end(answer);
    return;
  }
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  const cookie = req.headers.cookie ?? "";
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", pagePolicy);
  if (path === "/club-terms" || path.startsWith("/club-terms/")) {
    const content = await serveDocument(path.split("/")[2]);
    if (content) res.end(content);
    else res.writeHead(404).end(listPage("Условия клуба", null, noDocument));
    return;
  }
  if (path === "/author/payments") {
    await serveSales(req, res);
    return;
  }
  // An order needs to know whose it is; the caller answers 503 when it cannot.
  const cabinet = await readCabinet(cookie);
  if (path === "/orders" || path.startsWith("/orders/")) {
    await serveOrders(path, url, cookie, cabinet, res, signIn);
    return;
  }
  const singleOffer = /^\/offers\/[\da-f-]{36}$/.test(path);
  const catalogOf = async (route: string) => {
    const response = await get(route);
    if (response.status === 404) return null;
    return z
      .object({
        offers: z.array(offer),
        methods: z.array(methods),
        openClub: z.literal(true).optional(),
        link: linkStatus.optional(),
        freeClub: freeClub.optional(),
        openCourse: z.uuid().optional(),
      })
      .parse(await response.json());
  };
  const catalog = await catalogOf(
    singleOffer ? path.slice(1) + url.search : "offers",
  );
  if (singleOffer && catalog?.openClub) {
    res.writeHead(303, { location: "/club" }).end();
    return;
  }
  if (singleOffer && catalog?.openCourse) {
    res
      .writeHead(303, {
        location: "/courses/" + catalog.openCourse + "?published=1",
      })
      .end();
    return;
  }
  if (singleOffer && catalog?.link && catalog.link.state !== "open") {
    res.end(closedLinkPage(catalog.link, cabinet, signIn));
    return;
  }
  const items = catalog?.offers;
  const item = items?.[0];
  if (!singleOffer) {
    res.end(offersPage(items ?? [], cabinet));
    return;
  }
  if (!item) {
    res
      .writeHead(404)
      .end(
        listPage(
          "Предложение не найдено",
          cabinet,
          '<p class="empty">Проверь ссылку или выбери другое предложение.</p><a class="link" href="/offers">Предложения</a>',
        ),
      );
    return;
  }
  if (item.lifetimePurchase && item.openCourse) {
    res.end(memberCheckout(item, cabinet));
    return;
  }
  if (item.openCourse) {
    res.end(ownedPage(item, cabinet));
    return;
  }
  // A personal price stands alone, without the plans everyone sees.
  const clubOffers =
    !item.restoration && !catalog?.link && clubPart(item.parts)
      ? ((await catalogOf("offers").catch(() => null))?.offers ?? [])
          .filter((o) => clubPart(o.parts))
          .sort(
            (a, b) =>
              (clubPart(a.parts)?.months ?? 13) -
              (clubPart(b.parts)?.months ?? 13),
          )
      : [];
  res.end(
    offerPage(
      item,
      clubOffers,
      cabinet,
      url.searchParams.get("source"),
      cabinet ? await forCheckout(cookie, item) : undefined,
      catalog?.freeClub,
      cabinet && clubPart(item.parts)
        ? begunClub(await readOrders(cookie).catch(() => []))
        : undefined,
      url.searchParams.get("pay") === "foreign",
    ),
  );
}
async function serveOrders(
  path: string,
  url: URL,
  cookie: string,
  cabinet: Cabinet | null,
  res: ServerResponse,
  signIn: string,
) {
  const reply = await fetch(
    new URL("/api/v1/commerce/orders?enrollment=1", process.env.API_URL),
    {
      headers: { cookie, ...extendedClubPlans },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!reply.ok) {
    res
      .writeHead(reply.status)
      .end(
        listPage(
          "Мои покупки",
          cabinet,
          reply.status === 401
            ? `<div class="lockcard" style="margin-top: 14px"><div class="bt">Войди, чтобы увидеть покупки</div><a class="btn btn-acc" href="${signIn}" style="margin-top: 6px">Войти в кабинет</a></div>`
            : '<p class="empty">Заказы временно недоступны.</p>',
          true,
        ),
      );
    return;
  }
  const orders = orderView.array().parse(await reply.json());
  const id = path.split("/")[2];
  if (!id) {
    res.end(ordersPage(orders, cabinet));
    return;
  }
  const order = orders.find((o) => o.id === id);
  if (!order) {
    res
      .writeHead(404)
      .end(
        listPage(
          "Заказ не найден",
          cabinet,
          '<a class="link" href="/orders">Мои покупки</a>',
        ),
      );
    return;
  }
  const returning = url.searchParams.get("return") === "payment";
  const actions = order.paid ? await orderAgreement(cookie, order) : "";
  if (order.issued) {
    const courses = coursesIn(order);
    if (returning && order.paid && courses.length === 1 && courses[0])
      res.writeHead(303, { location: partRoute(courses[0]) }).end();
    else res.end(await issuedOrder(order, cabinet, cookie, actions));
  } else if (order.openCourse && !order.lifetimePurchase)
    res.end(ownedPage(order, cabinet, true));
  // A payment already begun and a closed link show the order itself: there is nothing to buy anew.
  else if (
    order.openCourse &&
    order.state !== "unknown" &&
    !order.editLocked &&
    !order.link
  )
    res.end(memberCheckout(order, cabinet));
  else
    res.end(
      unfinishedOrder(
        order,
        cabinet,
        returning,
        actions,
        url.searchParams.get("terms") === "changed",
        order.state === "failed" || order.state === "awaiting"
          ? await forCheckout(cookie, order)
          : undefined,
        begunClub(orders.filter((o) => o.id !== order.id)),
      ),
    );
}
