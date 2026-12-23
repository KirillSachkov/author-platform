// PROTOTYPE, throw away. One-page club landing built from scratch on /join.
// Question: does this page make a visitor want to join, and is joining easy?
// Real titles and lesson routes live in dist/ and are never committed.
import { readFileSync } from "node:fs";
import type { Cabinet, CourseCard } from "../../packages/contracts/cabinet.js";
import { isMember, longDate, plural } from "./cabinet-shell.js";
import { currentRole, rolePanel } from "./local-roles.js";
import { artDefs, courseArt, scene, type Scene } from "./club-landing-art.js";
import { icon } from "./graphics.js";
import { escapeHtml as h } from "./html.js";

interface Item {
  kind: string;
  title: string;
  art: Scene;
}
interface Course extends CourseCard {
  chapters: { title: string; lessons: string[] }[];
}
const local = (name: string) => new URL("../../" + name, import.meta.url);
const read = <T>(name: string) =>
  JSON.parse(readFileSync(local(name), "utf8")) as T;
// Placeholder prices around the announced 3 000 ₽ a month.
const terms = [
  { months: 1, label: "Месяц", total: 3000 },
  { months: 6, label: "Полгода", total: 15000 },
  { months: 12, label: "Год", total: 27000 },
];
const rub = (n: number) => n.toLocaleString("ru-RU").replace(/\s/g, "\u00a0");
const day = (at: string) =>
  new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "Europe/Moscow",
  }).format(new Date(at));

const date = (at: string) => longDate(at, "ifDifferent").replace(/\s*г\.$/, "");
const pointer = (cls: string) =>
  `<svg class="ptr ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2.5 20.5 10l-7 2.6L10.6 20z"/></svg>`;
const pair = `<span class="pair">${pointer("you")}${pointer("agent")}</span>`;

const pass = (id = "") =>
  `<div class="pass"${id ? ` id="${id}"` : ""}><div class="pass-in"><span class="pass-logo">sachkov<i>.dev</i></span>${pair}<b>Закрытый клуб</b><span class="pass-line"></span><span class="foil"></span></div></div>`;

// Examples of what appears in the club between lessons. They name no real person.
type Example =
  | { type: "post"; text: string; marks: string }
  | { type: "message"; name: string; tone: string; text: string }
  | { type: "file"; name: string; note: string }
  | { type: "review"; text: string };
const examples: Example[] = [
  {
    type: "message",
    name: "Аня",
    tone: "#ee7aae",
    text: "Скилл для отчётов собрался с первого раза, спасибо за разбор",
  },
  {
    type: "post",
    text: "Сравнил две модели на одной задаче. Показываю, где какая ошиблась",
    marks: "🔥 👍 ❤️",
  },
  { type: "file", name: "AGENTS.md", note: "Шаблон правил для агента" },
  { type: "review", text: "Бот для записи клиентов: где агенту нужен человек" },
  {
    type: "message",
    name: "Марк",
    tone: "#6ec9cb",
    text: "Кто подключал агента к своей базе? Поделюсь конфигом",
  },
  {
    type: "post",
    text: "Перенёс рабочую рутину на агента. Рассказываю, что получилось, а что нет",
    marks: "👍 🤝",
  },
  { type: "file", name: "checklist.md", note: "Проверка перед запуском" },
];

const questions = [
  [
    "Нужно ли уметь программировать?",
    "Нет. Курс «Идеальная агентская система» можно пройти без опыта разработки. AI Engineering рассчитан на тех, кто пишет код.",
  ],
  [
    "Найду ли я работу после клуба?",
    "Обещать этого не буду. Рынок сейчас меняется слишком быстро. Показываю, как сам использую ИИ в своих проектах, а ты забираешь то, что подходит тебе.",
  ],
  [
    "Когда откроется доступ?",
    "Сразу после оплаты. Курсы и записи появятся в кабинете, бот пришлёт личное приглашение в группу.",
  ],
  [
    "Как отключить продление?",
    "В кабинете, одной кнопкой. Оплаченный срок останется.",
  ],
  [
    "Можно ли оплатить иностранной картой?",
    "Да, разовой оплатой на выбранный срок.",
  ],
] as const;

// The page answers to who is looking: a guest, a signed-in buyer, a member or a former member.
export function clubLanding(cabinet: Cabinet | null, telegram: boolean) {
  const member = isMember(cabinet);
  const { expires, previous } = cabinet?.club ?? {};
  const term = expires ? "до " + date(expires) : "навсегда";
  const { courses } = read<{ courses: Course[] }>("join-prototype.json");
  const { orbit, goals, fresh } = read<{
    orbit: Item[];
    goals: { key: string; title: string; note: string; lessons: Item[] }[];
    fresh: (Item & { at: string })[];
  }>("join-landing.json");
  const [main, personal] = courses as [Course, Course];
  const lessons = courses.reduce((n, c) => n + c.lessons, 0);
  const count = (c: Course) =>
    `${plural(c.modules, ["глава", "главы", "глав"])}, ${plural(c.lessons, ["урок", "урока", "уроков"])}`;
  const action = previous ? "Вернуться" : "Вступить";
  const join = (cls = "cta") =>
    member
      ? `<a class="${cls}" href="/">Открыть клуб</a>`
      : `<button type="button" class="${cls}" data-join>${action}</button>`;
  const cost = "<b>3&nbsp;000&nbsp;₽ в месяц</b>";
  const note = member
    ? `<b>Ты в клубе</b>Доступ ${term}`
    : previous
      ? `${cost}Доступ закончился ${date(previous)}`
      : `${cost}Доступ сразу после оплаты`;
  const picker = (name: string) =>
    `<div class="terms" role="radiogroup" aria-label="Срок">${terms.map((t, i) => `<label><input type="radio" name="${name}" value="${t.months}" data-total="${t.total}" data-label="${t.label}"${i ? "" : " checked"}><span>${t.label}</span></label>`).join("")}</div>`;

  const hero = `<section class="hero" data-hero><div class="hero-pin">
<div class="hero-text"><div class="acts"><div class="act"><h1>Весь мой опыт с&nbsp;ИИ по&nbsp;одной подписке</h1><p>Курсы, эфиры, разборы и люди, которые тоже внедряют ИИ в свою работу.</p></div></div>
<div class="go">${join()}<span>${note}</span></div></div>
<div class="scene" data-scene aria-hidden="true">${pass("pass")}${orbit
    .map(
      (o) =>
        `<div class="orb">${scene(o.art)}<i>${h(o.kind)}</i><b>${h(o.title)}</b></div>`,
    )
    .join("")}</div>
</div></section>`;

  const course = (
    c: Course,
    cls: string,
    art: Parameters<typeof courseArt>[0],
    text: string,
  ) =>
    `<article class="tile ${cls}"><div class="tile-art">${courseArt(art)}</div><div class="tile-text"><h3>${h(c.title)}</h3><p>${text}</p><button type="button" class="more" data-open="course-${c.id}">Программа<small>${count(c)}</small></button></div></article>`;
  const bars = Array.from(
    { length: 44 },
    (_, i) =>
      `<i style="--h:${(22 + 70 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.37))).toFixed(0)}%;--d:${((i * 137) % 900) - 900}ms"></i>`,
  ).join("");
  const inside = `<section class="inside"><h2>Что внутри</h2><p class="lead">${plural(courses.length, ["курс", "курса", "курсов"])}, ${plural(lessons, ["урок", "урока", "уроков"])}, записи эфиров и закрытая группа. Доплачивать не нужно.</p><div class="bento">
${course(main, "fire", "engineering", "Полный путь инженера с агентами: от первого запуска до своей фабрики софта.")}
${course(personal, "sand", "system", "Личная система на каждый день. Без кода и для любой профессии.")}
<article class="tile dark live"><div class="wave" aria-hidden="true">${bars}</div><div class="tile-text"><h3>Эфиры</h3><p>Разбираю свежее в мире технологий и отвечаю на вопросы. Пропустил – есть запись.</p></div></article>
<article class="tile review" data-in><div class="doc" aria-hidden="true"><span></span><span></span><span class="hit"></span><span></span><span></span>${pointer("you")}<em class="who mine">Ты</em>${pointer("agent")}<em class="who his">Кирилл</em><q>Тут агенту не хватает примера</q></div><div class="tile-text"><h3>Разборы проектов</h3><p>Приносишь свой проект или вопрос, разбираем его вместе.</p></div></article>
<article class="tile chat" data-in><div class="tile-text"><span class="tg-mark">${icon("tg", 24)}</span><h3>Сообщество</h3><p>Закрытая группа в Telegram. Спрашиваешь, когда застрял, и видишь, как делают другие.</p></div><div class="tg-chat" aria-hidden="true"><header><span class="ava club">${pair}</span><span><b>Закрытый клуб</b>группа</span></header><div class="talk"><p style="--tone:#ee7aae"><b>Аня</b>Агент снова потерял контекст, что делать?<time>12:04</time></p><p class="re" style="--tone:#6ab3f3"><b>Кирилл<em>автор</em></b>Вынеси правила в отдельный файл. Вот мой<span class="att"><i>${icon("doc", 18)}</i>AGENTS.md</span><time>12:06</time></p><p class="mine">Заработало 🔥<time>12:19</time></p></div></div></article>
</div></section>`;

  const lesson = (f: Item & { at: string }) =>
    `<div class="fd ${f.kind === "Эфир" ? "air" : "les"}">${scene(f.art)}<span><i>${h(f.kind)}<time>${day(f.at)}</time></i><b>${h(f.title)}</b></span></div>`;
  const example = (e: Example) => {
    switch (e.type) {
      case "post":
        return `<div class="fd post"><i>Пост</i><b>${e.text}</b><small>${e.marks}</small></div>`;
      case "message":
        return `<div class="fd msg"><span class="ava" style="--tone:${e.tone}">${e.name[0]}</span><span><b style="color:${e.tone}">${e.name}</b>${e.text}</span></div>`;
      case "file":
        return `<div class="fd file"><span class="sheet-ico">${icon("doc", 24)}</span><span><i>Материал</i><b>${e.name}</b>${e.note}</span></div>`;
      case "review":
        return `<div class="fd rev">${pair}<span><i>Разбор проекта</i><b>${e.text}</b></span></div>`;
    }
  };
  // Lessons and examples alternate, then split into two lanes.
  const feed = Array.from({ length: Math.max(fresh.length, examples.length) })
    .flatMap((_, i) => [
      fresh[i] ? lesson(fresh[i]) : "",
      examples[i] ? example(examples[i]) : "",
    ])
    .filter(Boolean);
  const lane = (n: number) =>
    `<div class="lane">${feed.filter((_, i) => Math.floor(i / 2) % 2 === n).join("")}</div>`;
  const stream = `<section class="news"><div class="news-in"><div class="news-text"><h2>Клуб обновляется постоянно</h2><p>Новые уроки, эфиры, посты, разборы и сообщения сразу появляются внутри. Всё уже входит в подписку.</p>${join()}</div><div class="stream" data-stream aria-hidden="true">${lane(0)}${lane(1)}</div></div></section>`;

  const start = `<section class="start"><h2>Что хочешь сделать первым?</h2><div class="goals" role="tablist" aria-label="Цель">${goals.map((g, i) => `<button type="button" role="tab" id="t-${g.key}" aria-controls="g-${g.key}" aria-selected="${!i}" data-goal="${g.key}">${h(g.title)}</button>`).join("")}</div>
${goals.map((g, i) => `<div class="route" role="tabpanel" id="g-${g.key}" aria-labelledby="t-${g.key}"${i ? " hidden" : ""}><p>${h(g.note)}</p><ol>${g.lessons.map((l, n) => `<li style="--i:${n}">${scene(l.art)}<i>${h(l.kind)}</i><b>${h(l.title)}</b></li>`).join("")}</ol></div>`).join("")}</section>`;

  const offer = `<section class="price" id="price"><div class="price-in"><div class="price-main"><h2>Один доступ ко&nbsp;всему</h2>${picker("term")}<p class="sum"><b data-total>3&nbsp;000</b>&nbsp;₽</p><p class="per" data-per>Разовая оплата или продление каждый месяц</p>${join("cta big")}<button type="button" class="quiet" data-open="terms">Условия клуба</button></div>
<div class="slip" aria-hidden="true"><div class="slip-in"><b>Чек</b><p><span>Обед в маке</span><span data-lunch>× 5</span></p><p><span>Итого</span><span><span data-lunch-sum>3&nbsp;000</span>&nbsp;₽</span></p><hr><p class="same"><span>Клуб</span><span data-lunch-term>на месяц</span></p><p><span>Итого</span><span><span data-lunch-sum>3&nbsp;000</span>&nbsp;₽</span></p></div></div></div>
${cabinet ? "" : '<p class="already">Уже покупал мой курс? Клуб открыт тебе навсегда. <a href="/account">Войти</a></p>'}</section>`;
  const own = `<section class="price" id="price"><div class="price-in"><div class="price-main"><h2>Ты в клубе</h2><p class="until">Доступ ${term}</p>${join("cta big")}${expires ? '<a class="quiet" href="/club">Подписка и платежи</a>' : ""}</div>${pass()}</div></section>`;
  const price = member ? own : offer;

  const faq = `<section class="faq"><h2>Вопросы</h2><div>${questions.map(([q, a]) => `<details name="faq"><summary>${q}<span aria-hidden="true"></span></summary><p>${a}</p></details>`).join("")}</div></section>`;
  const end = `<section class="end">${pair}<p class="big">Приноси первую задачу</p><div class="go">${join()}<span>${note}</span></div></section>`;

  const close = `<button type="button" class="x" data-close aria-label="Закрыть">${icon("cross", 22)}</button>`;
  const sheet = (id: string, title: string, body: string) =>
    `<dialog class="sheet" id="${id}" aria-labelledby="${id}-t"><header><h2 id="${id}-t">${title}</h2>${close}</header><div class="sheet-in">${body}</div></dialog>`;
  const programme = (c: Course) =>
    c.chapters
      .map(
        (ch, i) =>
          `<details${i === 0 ? " open" : ""}><summary>${h(ch.title)}<small>${ch.lessons.length || "скоро"}</small></summary>${ch.lessons.length ? `<ol>${ch.lessons.map((l) => `<li>${h(l)}</li>`).join("")}</ol>` : "<p>Уроки готовятся. Откроются тебе сразу после выхода.</p>"}</details>`,
      )
      .join("");
  const checkout = `<dialog class="join" id="join" data-way="${telegram ? "telegram" : "mail"}" aria-labelledby="join-t"><div class="join-top">${close}${pass()}</div><div class="steps">
<section data-step="term"><h2 id="join-t">${previous ? "Вернуться в клуб" : "Вступить в клуб"}</h2>${picker("join-term")}<p class="sum"><b data-total>3&nbsp;000</b>&nbsp;₽</p>${
    cabinet
      ? '<button type="button" class="cta big" data-to="pay">Перейти к оплате</button>'
      : `<button type="button" class="cta big tg" data-to="pay" data-way="telegram">${icon("tg", 20)}Войти через Telegram</button><button type="button" class="alt" data-to="pay" data-way="mail">По почте</button><p class="hint">Через Telegram бот сразу позовёт тебя в группу</p>`
  }</section>
<section data-step="pay" hidden><h2>Осталось оплатить</h2><dl><div><dt>Клуб</dt><dd data-term>Месяц</dd></div><div><dt>К оплате</dt><dd><span data-total>3&nbsp;000</span>&nbsp;₽</dd></div></dl><label class="check"><input type="checkbox" data-agree><span>Принимаю <button type="button" data-open="terms">условия клуба</button></span></label><button type="button" class="cta big" data-to="done" data-pay>Оплатить картой или через СБП</button><button type="button" class="alt" data-to="term">Изменить срок</button></section>
<section data-step="done" hidden><h2>Ты в клубе</h2><div data-tg="yes"><p class="hint">Доступ открыт. Начни с двух шагов.</p><button type="button" class="cta big tg" data-close>${icon("tg", 20)}Войти в группу</button></div><div data-tg="no"><p class="hint">Доступ открыт. Группа клуба живёт в Telegram: подключи его, и бот пришлёт приглашение.</p><button type="button" class="cta big tg" data-close>${icon("tg", 20)}Подключить Telegram</button></div><button type="button" class="alt" data-close>Открыть первый урок</button></section>
</div><p class="demo">Макет: вход и оплата здесь не настоящие</p></dialog>`;
  const dialogs =
    checkout +
    courses
      .map((c) =>
        sheet(
          "course-" + c.id,
          h(c.title),
          `<p class="hint">${count(c)}</p>${programme(c)}${join("cta big")}`,
        ),
      )
      .join("") +
    sheet(
      "terms",
      "Условия клуба",
      '<p class="hint">Пример. Здесь откроется опубликованный текст условий.</p><h3>Что входит</h3><p>Все курсы клуба, записи эфиров и закрытая группа на оплаченный срок.</p><h3>Продление</h3><p>Включается только с твоего согласия. Отключается в кабинете.</p><h3>Возврат</h3><p>Порядок и сроки возврата.</p><h3>Продавец</h3><p>Реквизиты и контакты.</p>',
    );

  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Закрытый клуб Кирилла Сачкова</title><meta name="description" content="Курсы, эфиры, разборы и сообщество по одной подписке."><meta name="theme-color" content="#ffecda"><link rel="preload" href="/fonts/manrope.ttf" as="font" type="font/ttf" crossorigin><link rel="stylesheet" href="/club-landing.css"><script type="module" src="/club-landing.js"></script></head><body>${artDefs}${rolePanel(currentRole(cabinet), "alone")}
<main>${hero}${inside}${stream}${start}${price}${faq}${end}</main>
<footer class="foot"><a href="/">sachkov.dev</a><button type="button" data-open="terms">Условия клуба</button><a href="/account">${cabinet ? "Кабинет" : "Войти"}</a></footer>
<div class="dock" data-dock><span><b>Закрытый клуб</b>${member ? `<span>Доступ ${term}</span>` : "<span data-dock-price>3&nbsp;000&nbsp;₽ в месяц</span>"}</span>${join()}</div>
${dialogs}</body></html>`.replaceAll("3&nbsp;000", rub(3000));
}
