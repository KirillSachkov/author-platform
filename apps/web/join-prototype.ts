// PROTOTYPE, throw away. Three structures of the public club page on /join?variant=A|B|C.
// Question: how does a visitor see what the club holds before paying?
// Content is a local snapshot of the stand (dist/join-prototype.json), never committed.
import { readFileSync } from "node:fs";
import type { Cabinet, CourseCard } from "../../packages/contracts/cabinet.js";
import type { KnowledgeCard } from "../../packages/contracts/learning.js";
import { cabinetPage, plural } from "./cabinet-shell.js";
import { cardArt } from "./catalogue-cover.js";
import { courseMeta, kindLabel } from "./course-cards.js";
import { artwork, icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";
import {
  clubPart,
  clubTariffs,
  clubTerm,
  price,
  tariffTerms,
  type Offer,
} from "./orders.js";

interface Snapshot {
  courses: (CourseCard & {
    lessonsList?: string[];
    chapters?: { title: string; lessons: string[] }[];
  })[];
  cards: KnowledgeCard[];
  lives: { id: string; title: string; at: string }[];
  offers: Offer[];
}
const names = {
  A: "Витрина",
  B: "Содержание и цена рядом",
  C: "Клуб изнутри",
} as const;
type Variant = keyof typeof names;
export const variantOf = (value: string | null): Variant | undefined =>
  value === "A" || value === "B" || value === "C" ? value : undefined;

const day = (at: string) =>
  new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/Moscow",
  }).format(new Date(at));
const monthly = (o: Offer) => {
  const months = clubPart(o.parts)!.months;
  return months && months > 1
    ? `${price(Math.round(o.amount / months / 100) * 100)} в месяц`
    : "";
};

export function joinPrototype(variant: Variant, cabinet: Cabinet | null) {
  const data = JSON.parse(
    readFileSync(new URL("../../join-prototype.json", import.meta.url), "utf8"),
  ) as Snapshot;
  const { courses, lives } = data;
  const tariffs = clubTariffs(data.offers);
  const recordings = data.cards.filter((c) => c.live);
  const materials = data.cards.filter((c) => !c.live && !c.course);
  const lessons = courses.reduce((n, c) => n + c.lessons, 0);
  const upcoming = lives.filter((l) => Date.parse(l.at) > Date.now());

  const facts = [
    plural(courses.length, ["курс", "курса", "курсов"]),
    plural(lessons, ["урок", "урока", "уроков"]),
    ...(recordings.length
      ? [
          plural(recordings.length, [
            "запись эфира",
            "записи эфиров",
            "записей эфиров",
          ]),
        ]
      : []),
    ...(materials.length
      ? [plural(materials.length, ["материал", "материала", "материалов"])]
      : []),
    "группа в Telegram",
  ];
  const terms =
    '<button type="button" class="link" data-open="terms">Условия клуба</button>';
  const course = (c: Snapshot["courses"][number], locked = false) =>
    `<button type="button" class="ccard jp-card" data-open="course-${c.id}"><span class="cover">${artwork("cover-" + c.cover)}${locked ? `<span class="jp-lock">${icon("lock", 16)}</span>` : ""}</span><span class="cbody"><span class="ctitle">${h(c.title)}</span><span class="mono mutc">${courseMeta(c)}</span></span></button>`;
  const material = (c: KnowledgeCard, locked = false) =>
    `<div class="jp-mat"><span class="jp-art">${cardArt(c, false)}${locked ? `<span class="jp-lock">${icon("lock", 14)}</span>` : ""}</span><span><b>${h(c.title)}</b><span class="mono mutc">${c.live ? "Запись эфира" : kindLabel(c.fact)}</span></span></div>`;
  const programme = (c: Snapshot["courses"][number]) =>
    c.chapters?.length
      ? c.chapters
          .map(
            (ch, i) =>
              `<details class="jp-ch"><summary><span class="mono">${String(i + 1).padStart(2, "0")}</span>${h(ch.title)}<span class="mono mutc">${ch.lessons.length || "скоро"}</span></summary><ol>${ch.lessons.map((t) => `<li>${h(t)}</li>`).join("")}</ol></details>`,
          )
          .join("")
      : `<ol>${(c.lessonsList ?? []).map((t) => `<li>${h(t)}</li>`).join("")}</ol>`;
  const feature = (c: Snapshot["courses"][number]) =>
    `<article class="jp-feature"><span class="jp-cover">${artwork("cover-" + c.cover).replace("<svg", '<svg preserveAspectRatio="xMidYMid slice"')}</span><div><h3>${h(c.title)}</h3><p class="mono mutc">${courseMeta(c)}</p><ul>${(
      c.chapters ?? []
    )
      .slice(0, 4)
      .map((ch) => `<li>${icon("check", 16)}${h(ch.title)}</li>`)
      .join(
        "",
      )}</ul><button type="button" class="btn btn-sec sm" data-open="course-${c.id}">Вся программа</button></div></article>`;
  const talk = (c: KnowledgeCard) =>
    `<article class="jp-talk"><span class="jp-art">${cardArt(c, false)}</span><b>${h(c.title)}</b><p>${h(c.fact?.excerpt ?? "")}</p><span class="mono mutc">Запись эфира${c.fact?.publishedAt ? " · " + day(c.fact.publishedAt) : ""}</span></article>`;
  const live = (l: Snapshot["lives"][number]) =>
    `<div class="jp-live"><span class="jp-date">${day(l.at)}</span><b>${h(l.title)}</b></div>`;
  const more = (all: number, shown: number, words: [string, string, string]) =>
    all > shown
      ? `<p class="jp-more">И ещё ${plural(all - shown, words)}</p>`
      : "";
  const radios = tariffs
    .map(
      (o, i) =>
        `<label class="jo-plan"><input type="radio" name="offer" value="${o.id}" data-label="${clubTerm(clubPart(o.parts)!.months)} · ${price(o.amount)}"${i === 0 ? " checked" : ""}><span class="rt"><b>${clubTerm(clubPart(o.parts)!.months)}</b><span>${monthly(o) || tariffTerms(o)}</span></span><strong>${price(o.amount)}</strong></label>`,
    )
    .join("");
  const buy = (title: string) =>
    `<form class="jp-buy" action="/join"><h2 class="h2">${title}</h2>${radios}<button class="v4" type="submit">Вступить</button><p class="fine">Доступ откроется сразу после оплаты.</p>${terms}</form>`;
  const bar = `<div class="jp-bar"><span><b>Закрытый клуб</b><span data-choice>${tariffs[0] ? `${clubTerm(clubPart(tariffs[0].parts)!.months)} · ${price(tariffs[0].amount)}` : ""}</span></span><a class="btn btn-acc" href="#plans">Выбрать срок</a></div>`;
  const chat = `<div class="jp-chat"><div class="jp-msgs" aria-hidden="true"><span>Как лучше разбить сервис на модули?</span><span class="me">Покажи схему, разберём</span><span>Скинул, жду 👀</span></div><div><h2 class="h2">Сообщество в Telegram</h2><p>Закрытая группа участников: вопросы по урокам, разборы и анонсы. После оплаты бот пришлёт личное приглашение.</p></div></div>`;
  const questions = [
    [
      "Когда откроется доступ?",
      "Сразу после подтверждения оплаты. На странице появится «Ты в клубе», в Telegram придёт приглашение в группу.",
    ],
    [
      "Что будет, когда срок закончится?",
      "Доступ к курсам, материалам и группе закроется. Прогресс сохранится, вернуться можно в любой момент.",
    ],
    [
      "Можно ли платить иностранной картой?",
      "Да, для разовой оплаты. Способ выбирается перед оплатой.",
    ],
    [
      "Как отключить автопродление?",
      "В кабинете, одной кнопкой. Оплаченный срок останется.",
    ],
  ];
  const faq = `<section class="jp-sec"><h2 class="h2">Вопросы</h2><div class="jp-faq">${questions.map(([q, a]) => `<details><summary>${q}${icon("down", 18)}</summary><p>${a}</p></details>`).join("")}</div></section>`;
  const steps = `<section class="jp-sec"><h2 class="h2">Как вступить</h2><ol class="jp-steps"><li><b>Выбери срок</b><span>Месяц, полгода или год</span></li><li><b>Войди и оплати</b><span>Через Telegram или почту</span></li><li><b>Начинай</b><span>Курсы открыты, бот зовёт в группу</span></li></ol></section>`;

  const variantA = () =>
    `<div class="page jp jp-a">
<section class="jp-hero"><div><span class="jp-tag">${icon("crown", 18)}Закрытый клуб</span><h1>Все курсы, эфиры и люди рядом</h1><p>Учишься по курсам, смотришь разборы и спрашиваешь в чате, когда застрял. Одна подписка на всё.</p><a class="btn btn-acc" href="#plans">Вступить</a><ul>${facts.map((f) => `<li>${f}</li>`).join("")}</ul></div><div class="jp-fan" aria-hidden="true">${courses
      .slice(0, 3)
      .map((c) => `<span>${artwork("cover-" + c.cover)}</span>`)
      .join("")}</div></section>
<section class="jp-sec"><h2 class="h2">Курсы в клубе</h2>${courses.map(feature).join("")}</section>
<section class="jp-sec"><h2 class="h2">Эфиры</h2><p class="lead">Живые встречи с автором. Записи остаются в клубе.</p>${upcoming.slice(0, 3).map(live).join("")}<div class="jp-talks">${recordings.slice(0, 4).map(talk).join("")}</div>${more(recordings.length, 4, ["запись", "записи", "записей"])}</section>
${
  materials.length
    ? `<section class="jp-sec"><h2 class="h2">Материалы</h2><div class="jp-tiles">${materials
        .slice(0, 6)
        .map((c) => material(c))
        .join(
          "",
        )}</div>${more(materials.length, 6, ["материал", "материала", "материалов"])}</section>`
    : ""
}
${chat}${steps}
<section class="jp-sec" id="plans"><form class="jp-plans" action="/join"><h2 class="h2">Выбери срок</h2><div>${radios}</div><button class="v4" type="submit">Вступить</button>${terms}</form></section>${faq}${bar}</div>`;

  const variantB = () =>
    `<div class="page jp jp-b"><div class="jp-main"><header><span class="jp-tag">${icon("crown", 18)}Закрытый клуб</span><h1>Учись по курсам и спрашивай, когда застрял</h1><p>${facts.join(" · ")}</p></header>
<nav class="jp-jump" aria-label="Содержание"><a href="#courses">Курсы</a><a href="#lives">Эфиры</a>${materials.length ? '<a href="#materials">Материалы</a>' : ""}<a href="#chat">Сообщество</a><a href="#faq">Вопросы</a></nav>
<section class="jp-sec" id="courses"><h2 class="h2">Курсы</h2><div class="jp-rows">${courses.map((c) => `<details><summary><span class="jp-thumb">${artwork("cover-" + c.cover)}</span><span class="rt"><b>${h(c.title)}</b><span class="mono mutc">${courseMeta(c)}</span></span>${icon("down", 18)}</summary><div class="jp-in">${programme(c)}</div></details>`).join("")}</div></section>
<section class="jp-sec" id="lives"><h2 class="h2">Эфиры</h2>${upcoming.slice(0, 3).map(live).join("")}<div class="jp-talks">${recordings.slice(0, 4).map(talk).join("")}</div>${more(recordings.length, 6, ["запись", "записи", "записей"])}</section>
${
  materials.length
    ? `<section class="jp-sec" id="materials"><h2 class="h2">Материалы</h2><div class="jp-grid">${materials
        .slice(0, 8)
        .map((c) => material(c))
        .join(
          "",
        )}</div>${more(materials.length, 8, ["материал", "материала", "материалов"])}</section>`
    : ""
}
<div id="chat">${chat}</div><div id="faq">${faq}</div></div>
<aside id="plans">${buy("Вступить в клуб")}</aside>${bar}</div>`;

  const panels: [string, string, string][] = [
    [
      "courses",
      "Курсы",
      `<div class="ccards">${courses.map((c) => course(c, true)).join("")}</div>`,
    ],
    [
      "lives",
      "Эфиры",
      `${upcoming.slice(0, 3).map(live).join("")}<div class="jp-talks">${recordings.slice(0, 9).map(talk).join("")}</div>${more(recordings.length, 9, ["запись", "записи", "записей"])}`,
    ],
    [
      "materials",
      "Материалы",
      `<div class="jp-tiles">${materials
        .slice(0, 12)
        .map((c) => material(c, true))
        .join(
          "",
        )}</div>${more(materials.length, 12, ["материал", "материала", "материалов"])}`,
    ],
    ["chat", "Сообщество", chat],
  ];
  const counts: Record<string, number> = {
    courses: courses.length,
    lives: recordings.length + upcoming.length,
    materials: materials.length,
  };
  const shown = panels.filter(([key]) => counts[key] !== 0);
  const variantC = () =>
    `<div class="page jp jp-c"><section class="jp-strip"><div><span class="jp-tag">${icon("crown", 18)}Закрытый клуб</span><h1>Осмотрись внутри</h1><p>Так клуб выглядит для участника. Замки снимутся после оплаты.</p></div><a class="btn btn-acc" href="#plans">Вступить${tariffs[0] ? ` от ${price(Math.min(...tariffs.map((o) => o.amount)))}` : ""}</a></section>
<div class="jp-tabs" role="tablist" aria-label="Что внутри">${shown.map(([key, label], i) => `<button type="button" role="tab" aria-selected="${i === 0}" data-tab="${key}">${label}<span class="mono">${counts[key] ?? ""}</span></button>`).join("")}</div>
${shown.map(([key, , html], i) => `<section role="tabpanel" data-panel="${key}"${i ? " hidden" : ""}>${html}</section>`).join("")}
<section class="jp-sec" id="plans"><form class="jp-plans" action="/join"><h2 class="h2">Открыть всё</h2><div>${radios}</div><button class="v4" type="submit">Вступить</button>${terms}</form></section>${bar}</div>`;

  // Standalone page: the brand, sign-in and the way to pay, no navigation.
  const top = `<header class="jp-top"><div><span class="logo">sachkov<span>.dev</span></span>${cabinet ? "" : '<a class="link" href="/account?next=%2Fjoin">Войти</a>'}<a class="btn btn-acc sm" href="#plans">Вступить</a></div></header>`;
  const body = top + { A: variantA, B: variantB, C: variantC }[variant]();
  const sheet = (id: string, title: string, content: string) =>
    `<dialog class="jp-sheet" id="${id}" aria-labelledby="${id}-t"><header><h2 class="h2" id="${id}-t">${title}</h2><button type="button" class="ib" data-close aria-label="Закрыть">${icon("cross", 20)}</button></header><div class="jp-scroll">${content}</div></dialog>`;
  const sheets =
    sheet("terms", "Условия клуба", "<div data-terms>Загружаю…</div>") +
    courses
      .map((c) =>
        sheet(
          "course-" + c.id,
          h(c.title),
          `<span class="jp-cover">${artwork("cover-" + c.cover)}</span><p class="mono mutc">${courseMeta(c)}</p>${programme(c)}<a class="btn btn-acc" href="#plans" data-close>Вступить в клуб</a>`,
        ),
      )
      .join("");
  const keys = Object.keys(names) as Variant[];
  const step = (n: number) =>
    keys[(keys.indexOf(variant) + n + keys.length) % keys.length]!;
  const switcher = `<div class="jp-switch"><a href="/join?variant=${step(-1)}" data-prev aria-label="Предыдущий вариант">←</a><span>${variant} · ${names[variant]}</span><a href="/join?variant=${step(1)}" data-next aria-label="Следующий вариант">→</a></div>`;
  return cabinetPage({
    title: "Закрытый клуб",
    screen: "solo",
    cabinet,
    body,
    sheets: sheets + switcher,
    scripts: ["/join-prototype.js"],
  });
}
