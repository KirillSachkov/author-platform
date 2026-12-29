import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { extendedClubPlans } from "../../packages/contracts/commerce.js";
import {
  linkSources,
  personalLinks,
  personalLinksPath,
  type LinkSources,
  type PersonalLink,
} from "../../packages/contracts/personal-links.js";
import { courseSummary } from "../../packages/contracts/programmes.js";
import { adminDate, adminHead, adminShell, sendAdmin } from "./admin-shell.js";
import { refuse } from "./crm-api.js";
import { number, when } from "./crm-parts.js";
import { escapeHtml as h } from "./html.js";
import { cadence, discountTerms, partTerm, price } from "./orders.js";
import { monthChoices } from "./tariff-form.js";

export const linksRoute = "/author/payments?links=1";
type Course = z.infer<typeof courseSummary>;

async function read<T>(path: string, cookie: string, schema: z.ZodType<T>) {
  try {
    const reply = await fetch(new URL(path, process.env.API_URL), {
      headers: { cookie, ...extendedClubPlans },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    return reply.ok ? schema.parse(await reply.json()) : reply.status;
  } catch {
    return 503;
  }
}
const known = <T>(answer: T | number) =>
  typeof answer === "number" ? null : answer;

const states: Record<PersonalLink["state"], [string, string]> = {
  open: ["ok", "Можно купить"],
  busy: ["draft", "Идёт оплата"],
  used: ["", "Использована"],
  expired: ["", "Срок закончился"],
  disabled: ["err", "Отключена"],
};
function contents({ product, amount }: PersonalLink) {
  if (product.kind === "courses")
    return product.parts
      .map((p) => `${p.title} – ${partTerm(p).toLowerCase()}`)
      .join(", ");
  if (product.months === null || !product.recurring) return "Разовая оплата";
  return product.discount
    ? "Автопродление. " + discountTerms(product, amount)
    : `Автопродление, ${price(amount)} ${cadence(product.months)}`;
}
function recipient({ recipient: to }: PersonalLink) {
  if (!to) return "любой, у кого есть ссылка";
  if ("email" in to) return h(to.email);
  return h(to.username ? `${to.username} · ${to.telegram}` : to.telegram);
}
/** The script puts the time into the zone of this browser. */
const moment = (at: string) =>
  `<time datetime="${h(at)}" data-local-time>${adminDate(at, { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })} мск</time>`;
const copyButton = (link: PersonalLink, cls: string) =>
  `<button type="button" class="btn ${cls}" data-copy="${h(link.url)}"><span>Скопировать ссылку</span></button>`;

function buyers(link: PersonalLink) {
  return link.buyers.length
    ? `<ul class="rows pl-buyers">${link.buyers
        .map(
          (b) =>
            `<li class="row"><span class="rt"><a class="rtt" href="/author/support/students/${encodeURIComponent(b.account)}">${h(b.email ?? (b.telegram ? "Telegram " + b.telegram : "Без контакта"))}</a><span class="rts">${when(b.paidAt)}</span></span>${b.refunded ? '<span class="badge err">Возврат</span>' : ""}<a class="link" href="/author/support/${b.order}">Заказ</a></li>`,
        )
        .join("")}</ul>`
    : "";
}
/** A refused or closed payment can still be confirmed after its place has gone to another buyer. */
function paidTwice({ limit, purchases, buyers }: PersonalLink) {
  if (limit === null || purchases <= limit) return "";
  const kept = buyers.filter((b) => !b.refunded).length;
  return `<p class="pl-warn">Оплачено больше покупок, чем ты разрешил: одна из оплат подтвердилась, когда её место уже было свободно.${kept > limit ? " Лишнюю можно вернуть: открой её заказ, раздел «Платежи»." : ""}</p>`;
}
function card(link: PersonalLink) {
  const [tone, state] = states[link.state];
  const sellable = link.state === "open" || link.state === "busy";
  const facts = [
    ["Кому", recipient(link)],
    [
      "Куплено",
      link.limit === null
        ? `${number(link.purchases)}, без ограничения`
        : `${number(link.purchases)} из ${number(link.limit)}`,
    ],
    ...(link.expiresAt ? [["Действует до", moment(link.expiresAt)]] : []),
    ["Создана", when(link.createdAt)],
  ];
  return `<article class="card pl-card" data-link="${link.id}"><div class="pl-head"><h3 class="h2">${h(link.title)}</h3><b class="pl-price">${price(link.amount)}</b></div>
<p class="rts">${h(contents(link))}</p>
<p><span class="badge ${tone}">${state}</span></p>
${link.note ? `<p class="pl-note">${h(link.note)}</p>` : ""}
<dl class="cr-facts">${facts.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("")}</dl>${paidTwice(link)}${buyers(link)}
${sellable ? `<div class="adm-actions">${copyButton(link, "sm sec")}<button type="button" class="btn sm line" data-disable>Отключить</button></div><p class="fine" data-status role="status"></p>` : ""}</article>`;
}
function list(links: PersonalLink[] | null) {
  if (!links)
    return '<p class="ferr" role="alert">Не удалось загрузить список. Обнови страницу.</p>';
  return links.length
    ? `<div class="pl-list">${links.map(card).join("")}</div>`
    : '<p class="lead">Ссылок пока нет.</p>';
}
function created(link: PersonalLink) {
  return `<section class="card adm-form pl-created" aria-labelledby="created-title"><h2 class="h2" id="created-title">Ссылка готова</h2><p class="rts">${h(link.title)}, ${price(link.amount)}</p><output class="pl-address">${h(link.url)}</output>${copyButton(link, "pri")}<p class="fine" data-status role="status"></p></section>`;
}

// The form. `data-when` names the choices a block belongs to: the script hides and turns off
// the rest. The markup is the first choice already, so nothing jumps before the script.
const option = ([value, label]: readonly [string, string]) =>
  `<option value="${h(value)}">${h(label)}</option>`;
const select = (
  name: string,
  label: string,
  options: (readonly [string, string])[],
) =>
  `<label class="field"><span class="flab">${label}</span><select class="inp" name="${name}">${options.map(option).join("")}</select></label>`;
const input = (name: string, label: string, attributes: string) =>
  `<label class="field"><span class="flab">${label}</span><input class="inp" name="${name}" ${attributes}></label>`;
const money = (name: string, label: string, attributes = "required") =>
  input(
    name,
    label,
    `type="number" inputmode="decimal" min="0.01" step="0.01" max="21474836.47" ${attributes}`,
  );
const only = (choice: string, body: string, cls = "adm-stack") =>
  `<fieldset class="pl-set ${cls}" data-when="${choice}" hidden disabled>${body}</fieldset>`;

const months = `<fieldset class="pl-set" data-when="product=club">${select(
  "months",
  "Срок",
  [["lifetime", "Навсегда"], ...monthChoices.toReversed()],
)}</fieldset>`;
const payment = only(
  "months=" + monthChoices.map(([value]) => value).join("|"),
  `<div class="g2">${select("payment", "Оплата", [
    ["once", "Один раз"],
    ["auto", "С автопродлением"],
  ])}${only(
    "payment=auto",
    select("span", "Цена по ссылке действует", [
      ["all", "На все платежи"],
      ["first", "На первые платежи"],
    ]),
  )}</div>${only(
    "span=first",
    input(
      "periods",
      "Сколько платежей по этой цене",
      'type="number" inputmode="numeric" min="1" max="1200" value="1" required',
    ) + money("regular", "Обычная цена потом, ₽"),
    "g2",
  )}`,
);
function part(kind: "course" | "community", id: string, title: string) {
  return `<div class="pl-part"><label class="adm-check"><input type="checkbox" name="part" value="${kind}:${h(id)}"><span>${h(title)}${kind === "community" ? ' <span class="mut">группа</span>' : ""}</span></label>${only(
    `part=${kind}:${h(id)}`,
    `<input type="hidden" name="title-${h(id)}" value="${h(title)}">${select(
      "access-" + h(id),
      "Доступ",
      [
        ["forever", "Навсегда"],
        ["days", "На срок"],
      ],
    )}${only(
      `access-${h(id)}=days`,
      input(
        "days-" + h(id),
        "Дней",
        'type="number" inputmode="numeric" min="1" max="36500" value="30" required',
      ),
    )}`,
    "g2",
  )}</div>`;
}
const shares = (terms: LinkSources["offers"][number]) =>
  `В предложении: ${price(terms.amount)}, из них сопровождение ${price(terms.terms.supportAmount)}. Цена до скидки ${price(terms.terms.baseAmount)}.`;
function courseSet(courses: Course[] | null, sources: LinkSources | null) {
  if (!courses || !sources)
    return '<p class="ferr" role="alert">Не удалось загрузить курсы и предложения. Обнови страницу.</p>';
  if (!courses.length)
    return '<p class="lead">Опубликованных курсов пока нет.</p>';
  const { groups, offers } = sources;
  const terms = offers
    .map((o) =>
      only(
        "source=" + o.id,
        // The script ticks these parts when the offer is chosen.
        `<p class="fine" data-offer="${o.id}" data-support="${o.terms.supportAmount}" data-parts="${h(JSON.stringify(o.parts))}">${h(o.terms.summary)} <a class="link" href="${h(o.terms.url)}" target="_blank" rel="noopener noreferrer">Условия</a><br>${shares(o)}</p>`,
      ),
    )
    .join("");
  const own = `${input("label", "Текст у галочки согласия", 'maxlength="300" placeholder="Принимаю условия покупки" required')}${input("url", "Адрес документа", 'type="url" pattern="https://.*" maxlength="2048" placeholder="https://" required')}<label class="field"><span class="flab">Коротко для покупателя</span><textarea class="inp" name="summary" rows="2" maxlength="4000" required></textarea></label><label class="field"><span class="flab">Полный текст условий</span><textarea class="inp" name="text" rows="5" maxlength="100000" required></textarea></label>`;
  return `<label class="field"><span class="flab">Условия покупки</span><select class="inp" name="source" required>${option(["", "Выбери предложение"])}${offers.map((o) => option([o.id, `${o.title} – ${price(o.amount)}`])).join("")}${option(["own", "Ввести свои"])}</select></label>${terms}${only("source=own", own)}
<fieldset class="pl-set"><legend class="flab">Что входит</legend>${courses.map((c) => part("course", c.id, c.title)).join("")}${groups.map((g) => part("community", g.id, g.title)).join("")}</fieldset>
<div data-several hidden>${input("title", "Название покупки (необязательно)", 'maxlength="200"')}</div>`;
}
const support = only(
  "product=courses",
  `${input("support", "Из цены – за сопровождение, ₽", 'type="number" inputmode="decimal" min="0" step="0.01" max="21474836.47" value="0" required')}<p class="fine" data-materials></p>`,
);
const base = only(
  "product=courses",
  money("base", "Цена до скидки, ₽ (необязательно)", ""),
);

function form(courses: Course[] | null, sources: LinkSources | null) {
  const kind = (value: string, label: string, checked = "") =>
    `<label class="segb"><input class="adm-sr" type="radio" name="product" value="${value}" ${checked}>${label}</label>`;
  return `<form class="card adm-form" data-new-link autocomplete="off"><h2 class="h2">Новая ссылка</h2>
<div class="seg" role="radiogroup" aria-label="Что продаёшь">${kind("club", "Клуб", "checked")}${kind("courses", "Курс или набор")}</div>
${only("product=courses", courseSet(courses, sources))}
<div class="g2">${months}${money("price", "Цена, ₽")}${support}${base}</div>${payment}
<div class="g2"><div class="adm-stack">${select(
    "limit",
    "Сколько человек купит",
    [
      ["one", "Один"],
      ["several", "Несколько"],
      ["any", "Без ограничения"],
    ],
  )}${only("limit=several", input("count", "Число покупок", 'type="number" inputmode="numeric" min="2" max="2147483647" value="2" required'))}</div><div class="adm-stack">${select(
    "recipient",
    "Для кого",
    [
      ["any", "Любой, у кого есть ссылка"],
      ["email", "Человек с этой почтой"],
      ["telegram", "Человек в Telegram"],
    ],
  )}${only("recipient=email", input("email", "Почта кабинета", 'type="email" maxlength="254" autocapitalize="none" required'))}${only("recipient=telegram", input("telegram", "Номер или @имя", 'maxlength="64" autocapitalize="none" spellcheck="false" required'))}</div><div class="adm-stack">${select(
    "expiry",
    "Действует",
    [
      ["never", "Без срока"],
      ["until", "До даты"],
    ],
  )}${only("expiry=until", input("until", "Дата и время", 'type="datetime-local" required') + '<p class="fine" data-zone></p>')}</div>${input("note", "Заметка для себя (необязательно)", 'maxlength="1000"')}</div>
<p class="pl-warn" data-when="limit=one recipient=any">Ссылку можно переслать. Купит тот, кто оплатит первым.</p>
<button class="btn pri">Создать ссылку</button><p class="fine" data-status role="status"></p></form>`;
}

export async function serveLinks(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const cookie = req.headers.cookie ?? "";
  const [answer, sources, courses] = await Promise.all([
    read(personalLinksPath, cookie, personalLinks),
    read(personalLinksPath + "/sources", cookie, linkSources),
    read(
      "/api/v1/courses?published=1",
      cookie,
      z.object({ courses: z.array(courseSummary) }),
    ),
  ]);
  if (answer === 401 || answer === 403) return refuse(res, answer);
  const links = known(answer)?.links ?? null;
  const made = links?.find(
    (l) => l.id === url.searchParams.get("created") && l.state === "open",
  );
  sendAdmin(
    res,
    links ? 200 : 503,
    adminShell({
      title: "Личные ссылки",
      active: "sales",
      narrow: true,
      scripts: ["/personal-links.js"],
      body: `${adminHead("Личные ссылки", '<a class="link" href="/author/payments">Все продажи</a>')}
<p class="lead pl-lead">Продай клуб или курс по своей цене, даже когда продажи закрыты. Ссылки нет в каталоге, её адрес знает только тот, кому ты его дашь.</p>
${made ? created(made) : ""}${form(known(courses)?.courses ?? null, known(sources))}
<div class="sh"><h2 class="h2">Созданные ссылки</h2></div>${list(links)}`,
    }),
  );
}
