import { buyerSupportLink } from "./buyer-support.js";
import { cabinetHead } from "./cabinet-shell.js";
export function accountPage(authorPage: boolean, entry = false) {
  const title = authorPage
    ? "Раздел автора"
    : entry
      ? "Вход"
      : "Личный кабинет";
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Авторская платформа</title>
  ${cabinetHead}
  <script type="module" src="/account.js"></script>
</head>
<body class="${entry ? "entry" : "account"}">
  ${entry ? '<header class="brand">sachkov<span>.dev</span></header>' : ""}
  <main>
    <nav aria-label="Навигация" ${entry ? "hidden" : ""}><a href="${authorPage ? "/account" : "/"}">${authorPage ? "Личный кабинет" : "На главную"}</a></nav>
    ${entry ? '<span class="auth-mark" aria-hidden="true">s.</span>' : ""}
    <h1>${title}</h1>
    <div class="panel">
      <section id="loading"><p role="status">Загружаем…</p></section>
      <section id="unavailable" hidden>
        <h2 tabindex="-1">Не удалось загрузить страницу</h2>
        <button id="retry" class="secondary" type="button">Попробовать снова</button>
      </section>
      <section id="denied" hidden>
        <h2 id="denied-title" tabindex="-1">Доступ закрыт</h2>
        <p id="denied-detail"></p>
      </section>
      <section id="email-step" hidden>
        <h2 tabindex="-1" ${entry ? "hidden" : ""}>Вход по почте</h2>
        <p class="muted email-intro" ${entry ? "hidden" : ""}>Пришлём код на твой адрес. Для входа через Telegram укажи почту связанного кабинета.</p>
        <form id="email-form" method="post">
          <label for="email">Адрес почты</label>
          <input id="email" name="email" placeholder="name@example.com" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254" required>
          <button class="primary" type="submit">Получить код</button>
          ${entry ? '<span class="separator">или</span>' : ""}
          <button id="telegram-login" class="secondary" title="Укажи почту кабинета, связанного с Telegram" type="submit"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M21.5 4.2L2.9 11.4c-1.3.5-1.3 1.2-.2 1.6l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.4l2.3-2.2 4.7 3.5c.9.5 1.7-.8 1.7-.8l3.1-14.6c.3-1.3-.5-1.9-1.4-1.6z"/></svg>Войти через Telegram</button>
          ${entry ? '<small class="muted">Для входа через бота укажи почту связанного кабинета.</small>' : ""}
        </form>
      </section>
      <section id="code-step" hidden>
        <h2 tabindex="-1">Введи код из письма</h2>
        <p class="muted">Код отправлен на <strong id="recipient"></strong>.</p>
        <form id="code-form" method="post">
          <label for="code">Код из письма</label>
          <input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]+" required>
          <button class="primary" type="submit">Войти</button>
        </form>
        <div class="actions">
          <button id="resend" class="secondary" type="button">Отправить код ещё раз</button>
          <button id="edit-email" class="secondary" type="button">Изменить адрес</button>
        </div>
      </section>
      <section id="signed-in" hidden>
        <h2 tabindex="-1">${authorPage ? "Доступ автора подтверждён" : "Ты вошёл в кабинет"}</h2>
        <dl>
          <dt>Почта</dt><dd id="account-email"></dd>
          <dt>Роль</dt><dd id="account-role"></dd>
          <div id="account-telegram" hidden>
            <dt>Telegram подключён</dt><dd id="account-telegram-id"></dd>
          </div>
        </dl>
        ${authorPage ? '<p><a href="/author/materials">Материалы</a></p><p><a href="/author/funnels">Цепочки бота</a></p><p><a href="/author/clients">Агентские клиенты</a></p><p><a href="/courses/live">Расписание эфиров</a></p><p><a href="/courses/announcements/new">Создать объявление</a></p><p><a href="/author/support">Поддержка покупателей</a></p>' : ""}
        ${authorPage ? "" : '<nav aria-label="Моё обучение"><a href="/courses/library#courses">Мои курсы</a> · <a href="/courses/library#materials">Мои материалы</a> · <a href="/orders">Покупки</a> · <a href="/club">Клуб</a></nav>'}
        ${authorPage ? "" : '<fieldset><legend>Уведомления в Telegram</legend><label><input id="news-preference" type="checkbox" disabled aria-describedby="news-help">Новости и новые материалы</label><p id="news-help">Бот присылает объявления автора и обновления содержания твоих курсов и клуба. Объявления на главной, коды входа и сообщения о покупках доступны при любом выборе.</p><p id="news-feedback" role="status"></p><label><input id="announcements-preference" type="checkbox" disabled aria-describedby="announcements-help">Анонсы и начало эфиров</label><p id="announcements-help">Бот пришлёт анонс или сообщение о фактическом начале, когда автор выберет отправку для доступного тебе эфира.</p><p id="announcements-feedback" role="status"></p><label><input id="reminders-preference" type="checkbox" disabled aria-describedby="reminders-help">Напоминания о выбранных эфирах</label><p id="reminders-help">За час до эфира бот напомнит только о встречах, где ты нажал «Напомнить». Общие анонсы можно выключить отдельно.</p><p id="reminders-feedback" role="status"></p></fieldset>'}
        <label class="appearance" for="cabinet-theme">Оформление<select id="cabinet-theme"><option value="system">Как в системе</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select></label>
        <p><a href="/courses">Программы курсов</a></p>
        <p id="author-link" hidden><a href="/author">Раздел автора</a></p>
        <div class="actions">
          <button id="change-email" type="button" class="secondary" ${authorPage ? "hidden" : ""}>Сменить почту</button>
          <button id="telegram-link" type="button" class="secondary" hidden>Подключить Telegram</button>
          <button id="replace-telegram" type="button" class="secondary" hidden>Заменить Telegram</button>
          <button id="unlink-telegram" type="button" class="secondary" hidden>Отвязать Telegram</button>
          <p id="telegram-link-error" role="status" hidden>Не удалось проверить привязку Telegram.</p>
          <button id="telegram-link-retry" type="button" class="secondary" hidden>Проверить привязку ещё раз</button>
          <button id="sign-out" type="button" class="secondary">Выйти</button>
        </div>
      </section>
      <section id="contact-step" hidden>
        <h2 id="contact-title" tabindex="-1">Смена почты</h2>
        <p id="contact-detail" class="muted" hidden></p>
        <p id="contact-number" hidden>Сверь номер запроса <strong id="contact-confirmation"></strong> в личном чате с ботом. Подтверди запрос кнопкой в боте и вернись в эту вкладку.</p>
        <p id="contact-controlled" hidden>Тестовый режим. Передай синтетическому боту команду <code id="contact-command"></code></p>
        <form id="contact-form" method="post">
          <div id="contact-address">
            <label for="contact-email">Новая почта</label>
            <input id="contact-email" name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254" required>
          </div>
          <div id="contact-method-field" hidden>
            <label for="contact-method">Подтвердить смену через</label>
            <select id="contact-method" disabled>
              <option value="email">Текущую почту</option>
              <option value="telegram">Привязанный Telegram</option>
            </select>
          </div>
          <div id="contact-code-field" hidden>
            <label for="contact-code">Код из письма</label>
            <input id="contact-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" disabled required>
          </div>
          <a id="contact-bot" class="primary" target="_blank" rel="noopener noreferrer" hidden>Открыть бота в Telegram</a>
          <button id="contact-submit" class="primary" type="submit">Продолжить</button>
        </form>
        <div class="actions">
          <button id="contact-status" class="secondary" type="button" hidden>Проверить состояние запроса</button>
          <button id="contact-cancel" class="secondary" type="button">Отменить</button>
        </div>
      </section>
      <section id="telegram-step" hidden>
        <h2 id="telegram-title" tabindex="-1">Подтверждение через Telegram</h2>
        <p id="telegram-wait">В личном чате с ботом сверь номер запроса <strong id="telegram-attempt"></strong>, подтверди запрос и вернись в эту вкладку.</p>
        <p id="telegram-controlled" hidden>Тестовый режим. Передай синтетическому боту команду <code id="telegram-command"></code></p>
        <p id="telegram-approved" tabindex="-1" hidden>Сверь Telegram ID <strong id="telegram-id"></strong> со своим аккаунтом. Если ID совпадает, подтверди действие в этой вкладке.</p>
        <div class="actions">
          <a id="telegram-bot" class="primary" target="_blank" rel="noopener noreferrer" hidden>Открыть бота в Telegram</a>
          <button id="telegram-check" type="button" class="secondary">Проверить подтверждение</button>
          <button id="telegram-complete" type="button" class="primary" hidden>Подтвердить</button>
          <button id="telegram-cancel" type="button" class="secondary">Отменить</button>
        </div>
      </section>
      <p id="feedback" role="status" aria-live="polite" aria-atomic="true"></p>
      ${authorPage ? "" : buyerSupportLink()}
      <noscript><p>Для входа включи JavaScript в браузере.</p></noscript>
    </div>
  </main>
</body>
</html>`;
}
