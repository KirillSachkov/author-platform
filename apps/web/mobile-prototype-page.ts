import type { IncomingMessage, ServerResponse } from "node:http";
import type { z } from "zod";
import type { offer, orderView } from "../../packages/contracts/commerce.js";
import type { BlockBody, Draft } from "../../packages/contracts/materials.js";
import type {
  course,
  lessonInfo,
} from "../../packages/contracts/programmes.js";
import type { telegramStatusResult } from "../../packages/contracts/telegram.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { verificationRoute } from "./feature-check-page.js";
import { escapeHtml } from "./html.js";

export const mobilePrototypeRoute = verificationRoute + "/mobile-prototype";
export const mobilePrototypeScript = mobilePrototypeRoute + "/preview.js";

// Every layout presents the same sample of the platform screen contracts.
const programme = { title: "Надёжные фоновые задачи" } satisfies Pick<
  z.infer<typeof course>,
  "title"
>;
const lesson = { title: "Безопасный повтор", open: true } satisfies Pick<
  z.infer<typeof lessonInfo>,
  "title" | "open"
>;
const draft = { title: lesson.title } satisfies Pick<Draft, "title">;
const lessonBlock = {
  kind: "text",
  style: "paragraph",
  text: "Операция может выполниться дважды. Сохрани ключ операции вместе с результатом, чтобы повтор вернул тот же результат.",
} satisfies BlockBody;
const purchase = {
  title: programme.title,
  amount: 240000,
  currency: "RUB",
} satisfies Pick<z.infer<typeof offer>, "title" | "amount" | "currency">;
const price = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: purchase.currency,
  maximumFractionDigits: 0,
}).format(purchase.amount / 100);

const orderStates = {
  pending: "awaiting",
  error: "failed",
  telegram: "issued",
} as const satisfies Record<string, z.infer<typeof orderView>["state"]>;
const orderStatus = {
  [orderStates.pending]: [
    "Ждём подтверждение оплаты",
    "Доступ откроется после подтверждения. Повторная оплата сейчас не нужна.",
  ],
  [orderStates.error]: [
    "Оплата отклонена",
    "Банк отклонил попытку. Можно вернуться к условиям и попробовать ещё раз.",
  ],
  [orderStates.telegram]: [
    "Оплата подтверждена",
    "Бессрочный доступ к курсу открыт.",
  ],
};
const telegramReturn = {
  state: "approved",
  telegramId: "41044",
} satisfies z.infer<typeof telegramStatusResult>;
const telegramStatus = { [telegramReturn.state]: "Telegram подтвердил запрос" };

const variants = {
  dock: "Нижняя панель",
  tabs: "Верхние вкладки",
  context: "Переходы по ходу",
};
const screens = {
  programme: "Программа",
  lesson: "Урок",
  edit: "Редактирование",
  checkout: "Оплата",
  bot: "Подтверждение в боте",
  telegram: "Возврат из Telegram",
  pending: "Ожидание",
  error: "Ошибка",
};
type Variant = keyof typeof variants;
type Screen = keyof typeof screens;
const variantOrder = Object.keys(variants) as Variant[];
const screenOrder = Object.keys(screens) as Screen[];

function url(variant: Variant, screen: Screen) {
  return `${mobilePrototypeRoute}?variant=${variant}&amp;screen=${screen}`;
}

function renderPrototype(variant: Variant, screen: Screen) {
  const link = (target: Screen, label = screens[target], className = "") =>
    `<a href="${url(variant, target)}"${className ? ` class="${className}"` : ""}${screen === target ? ' aria-current="page"' : ""}>${label}</a>`;
  const go = (target: Screen, label: string) => link(target, label, "action");

  const [waitingTitle, waitingText] = orderStatus[orderStates.pending];
  const [errorTitle, errorText] = orderStatus[orderStates.error];
  const [paidTitle, paidText] = orderStatus[orderStates.telegram];
  const content: Record<Screen, string> = {
    programme: `<p class="eyebrow">Программа курса</p><h1>${programme.title}</h1>
      <p>Проектируем очереди, которые выдерживают задержки и повторы.</p>
      <section aria-label="Уроки курса"><h2>Повтор и восстановление</h2>
        <ol class="lessons"><li>${link("lesson", lesson.title)}<small>${lesson.open ? "Открытый урок" : "По доступу"}</small></li>
        <li>Обработка задержек <small>После покупки</small></li></ol>
      </section>${go("checkout", `Купить курс · ${price}`)}`,
    lesson: `<p class="eyebrow">Открытый урок</p><h1>${lesson.title}</h1>
      <p>${lessonBlock.text}</p>
      <pre><code>if (result.exists(key)) {
  return result.get(key)
}</code></pre>
      ${link("edit", "Редактировать урок", "secondary")}`,
    edit: `<p class="eyebrow">Черновик урока</p><h1>Редактирование</h1>
      <form id="preview-form" hidden>
        <label for="draft-title">Название урока</label>
        <input id="draft-title" required maxlength="120" value="${escapeHtml(draft.title)}">
        <label for="draft-text">Текст блока</label>
        <textarea id="draft-text" required maxlength="1000" rows="5">${escapeHtml(lessonBlock.text)}</textarea>
        <button class="action">Показать предпросмотр</button>
      </form>
      <section id="draft-preview" hidden>
        <h2>Предпросмотр черновика</h2><h3></h3><p></p>
      </section>
      <noscript><p>Для предпросмотра правок включи JavaScript.</p></noscript>
      ${link("lesson", "К опубликованному уроку", "secondary")}`,
    checkout: `<p class="eyebrow">Разовая покупка</p><h1>Оплата курса</h1>
      <dl><div><dt>Курс</dt><dd>${purchase.title}</dd></div>
      <div><dt>Доступ</dt><dd>Бессрочный</dd></div>
      <div><dt>К оплате</dt><dd><strong>${price}</strong></dd></div></dl>
      ${go("pending", "Имитировать оплату")}`,
    bot: `<p class="eyebrow">Имитация Telegram</p><h1>Подтверждение в боте</h1>
      <div class="notice" role="status"><strong>${paidTitle}</strong><p>${paidText}</p></div>
      <p>Подтверди вход, чтобы вернуться к купленному курсу.</p>
      ${go("telegram", "Подтвердить и вернуться в браузер")}`,
    telegram: `<p class="eyebrow">Возврат из Telegram</p><h1>${telegramStatus[telegramReturn.state]}</h1>
      <div class="notice" role="status"><strong>${paidTitle}</strong><p>${paidText}</p></div>
      <p>Запрос подтверждён. Можно продолжить в исходной вкладке.</p>
      ${go("lesson", "Продолжить урок")}`,
    pending: `<p class="eyebrow">Статус покупки</p><h1>${waitingTitle}</h1>
      <div class="notice" role="status"><p>${waitingText}</p></div>
      ${go("bot", "Подтвердить оплату и открыть учебного бота")}
      ${link("error", "Показать отказ банка", "secondary")}`,
    error: `<p class="eyebrow">Статус покупки</p><h1>${errorTitle}</h1>
      <div class="notice error" role="alert"><p>${errorText}</p></div>
      ${go("checkout", "Вернуться к оплате")}`,
  };

  const purchaseScreens: Screen[] = [
    "checkout",
    "pending",
    "error",
    "bot",
    "telegram",
  ];
  const purchaseTab = purchaseScreens.includes(screen) ? screen : "checkout";
  const tabs = `<nav class="tabs" aria-label="Разделы курса">
    ${link("programme", "Программа", "tab")}
    ${link("lesson", "Урок", "tab")}
    ${link(purchaseTab, "Покупка", "tab")}
  </nav>`;
  const layouts: Record<Variant, string> = {
    dock: `<main>${content[screen]}</main>
      <nav class="dock" aria-label="Нижняя навигация курса">
        <details class="course-menu">
          <summary class="tab">Программа <span aria-hidden="true">⌃</span></summary>
          <div>
            ${link("programme", "Вся программа", "secondary")}
            ${link("lesson", lesson.title, "secondary")}
          </div>
        </details>
        ${link("lesson", "Урок", "tab")}
      </nav>`,
    tabs: `${tabs}<main>${content[screen]}</main>`,
    context: `<main>
      ${screen === "programme" ? "" : link("programme", "← К программе", "back")}
      ${content[screen]}
    </main>`,
  };

  const index = variantOrder.indexOf(variant);
  const previous = variantOrder.at(index - 1) ?? variant;
  const next = variantOrder[(index + 1) % variantOrder.length] ?? variant;

  return `<header class="review">
    <a href="${verificationRoute}#check-44">← Реестр проверок</a>
    <details>
      <summary>Экраны для сравнения</summary>
      <nav aria-label="Экраны для сравнения">${screenOrder.map((target) => link(target)).join("")}</nav>
    </details>
    <p>Демонстрация · учебные данные</p>
  </header>
  <div class="candidate ${variant}-layout">${layouts[variant]}</div>
  <nav class="switcher" aria-label="Варианты навигации">
    <a href="${url(previous, screen)}" rel="prev" aria-label="Предыдущий вариант">←</a>
    <strong>${variants[variant]}</strong>
    <a href="${url(next, screen)}" rel="next" aria-label="Следующий вариант">→</a>
  </nav>`;
}

const styles = `
  :root { color-scheme: light; font: 16px/1.5 system-ui,sans-serif; color: #222922; background: #eeeee8 }
  * { box-sizing: border-box }
  body { margin: 0 }
  a { color: #245440; text-underline-offset: .2em }
  :focus-visible { outline: 3px solid #247150; outline-offset: 2px }
  a, summary, button { touch-action: manipulation }
  .review, .candidate { width: min(100%, 32rem); margin-inline: auto }
  .review { padding: .25rem 1.125rem; color: #49554e; font-size: .875rem }
  .review > a, summary { display: block; min-height: 44px; align-content: center }
  .review p { margin: 0 0 .75rem }
  summary { cursor: pointer; font-weight: 650 }
  details nav { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .25rem }
  details a { min-height: 44px; align-content: center }
  .candidate { min-height: 68vh; background: #fdfcf7; border-top: 1px solid #d1d6cc; padding-bottom: calc(6rem + env(safe-area-inset-bottom)) }
  main { padding: 1.25rem 1.125rem; overflow-wrap: anywhere }
  h1 { margin: .35rem 0 1rem; font: 2.25rem/1.06 Georgia,serif; letter-spacing: -.035em; text-wrap: balance }
  h2 { font-size: 1.125rem }
  main p { max-width: 42ch }
  .eyebrow { color: #41604e; font-size: .875rem; font-weight: 650; margin: 0 }
  .action, .secondary, .back, .tab { display: block; min-height: 44px; align-content: center; font-weight: 650 }
  .action { width: 100%; margin-block: 1rem .25rem; padding: .65rem .8rem; text-align: center; color: #fff; background: #245440; border: 0; border-radius: .65rem; text-decoration: none; font-size: 1rem; cursor: pointer }
  .secondary { margin-top: .35rem }
  .back { margin: -.5rem 0 .75rem }
  .lessons { padding-inline: 1.55rem .75rem; background: #f2f2e9; border-radius: .65rem }
  .lessons li { padding: .65rem .15rem }
  .lessons li + li { border-top: 1px solid #d1d6cc }
  .lessons a { display: block; min-height: 44px; align-content: center }
  .lessons small { display: block; color: #49554e }
  dl, .notice { padding: .75rem; border: 1px solid #d1d6cc; border-radius: .65rem; background: #f2f2e9 }
  dl div { display: grid; grid-template-columns: minmax(5rem, 1fr) minmax(0, 2fr); gap: .5rem; padding: .35rem 0 }
  dt { color: #49554e }
  dd { margin: 0; text-align: end }
  .notice p { margin: .25rem 0 }
  .error { background: #f9ece9; border-color: #dfb5ae; color: #772e25 }
  pre { overflow: auto; white-space: pre-wrap; padding: .75rem; background: #e8eee7; border-radius: .65rem }
  label, input, textarea { display: block; width: 100% }
  label { margin-top: .65rem; font-weight: 650 }
  input, textarea { min-height: 44px; margin-top: .25rem; padding: .65rem; border: 1px solid #718177; border-radius: .45rem; font: inherit; color: inherit; background: white }
  #draft-preview { border-top: 1px solid #d1d6cc; margin-top: 1.25rem }
  #draft-preview p { white-space: pre-wrap }
  .tabs, .dock { display: flex; gap: .25rem; padding: .25rem .75rem; background: #fdfcf7 }
  .tab { flex: 1; min-width: 0; border-radius: .5rem; text-align: center; font-size: .875rem; text-decoration: none }
  .tab[aria-current] { background: #e0ebe2 }
  .tabs { position: sticky; top: 0; border-bottom: 1px solid #d1d6cc }
  .dock { position: fixed; z-index: 1; width: min(100%, 32rem); bottom: calc(3.7rem + env(safe-area-inset-bottom)); border-top: 1px solid #d1d6cc }
  .course-menu { flex: 1; min-width: 0 }
  .course-menu summary { list-style: none; background: #f2f2e9 }
  .course-menu summary::-webkit-details-marker { display: none }
  .course-menu div { position: absolute; inset: auto .75rem calc(100% + .25rem); padding: .5rem .75rem; border: 1px solid #d1d6cc; border-radius: .65rem; background: #fdfcf7; box-shadow: 0 .2rem .8rem #202d2d33 }
  .candidate.dock-layout { padding-bottom: calc(9rem + env(safe-area-inset-bottom)) }
  .switcher { position: fixed; z-index: 2; inset: auto 0 calc(.45rem + env(safe-area-inset-bottom)); width: min(calc(100% - 1.5rem), 22rem); margin-inline: auto; display: grid; grid-template-columns: 48px 1fr 48px; align-items: center; border-radius: 2rem; background: #202d2d; color: white; box-shadow: 0 .2rem .8rem #202d2d33; text-align: center; font-size: .875rem }
  .switcher a { color: white; min-height: 44px; align-content: center; text-decoration: none; font-size: 1.25rem }
`;

export async function serveMobilePrototype(
  req: IncomingMessage,
  res: ServerResponse,
  requestUrl: URL,
) {
  const access = await readAuthorAccess(req.headers.cookie);
  const requestedVariant = requestUrl.searchParams.get("variant");
  const requestedScreen = requestUrl.searchParams.get("screen");
  const variant =
    variantOrder.find((value) => value === requestedVariant) ?? "dock";
  const screen =
    screenOrder.find((value) => value === requestedScreen) ?? "programme";
  const body =
    access === 200
      ? renderPrototype(variant, screen)
      : `<main><h1>Мобильные прототипы</h1><p>${
          {
            401: "Войди в личный кабинет по почте.",
            403: "Эта страница доступна автору.",
            503: "Не удалось проверить доступ. Обнови страницу позже.",
          }[access]
        }</p><a href="/account">Личный кабинет</a></main>`;
  res.writeHead(access, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
  }).end(`<!doctype html>
<html lang="ru" data-scheme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Мобильные прототипы · Авторская платформа</title>
<style>${styles}</style>
${access === 200 ? `<script type="module" src="${mobilePrototypeScript}"></script>` : ""}
</head>
<body>${body}</body>
</html>`);
}
