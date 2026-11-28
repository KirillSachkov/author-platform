export function accountPage(authorPage: boolean) {
  const title = authorPage ? "Раздел автора" : "Личный кабинет";
  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Авторская платформа</title>
  <style>
    :root {
      color-scheme: light;
      font: 16px/1.5 system-ui, sans-serif;
      color: #202c28;
      background: #f7f8f4;
    }
    * { box-sizing: border-box; }
    body { margin: 0; }
    main { width: min(100%, 32rem); margin-inline: auto; padding: 1.25rem 1rem 3rem; }
    nav { margin-block-end: clamp(1.5rem, 8vw, 3rem); }
    a { color: #23583f; text-underline-offset: .2em; }
    a, button { min-height: 44px; display: inline-flex; align-items: center; }
    h1 { font: normal clamp(2rem, 8vw, 2.75rem)/1.1 Georgia, serif; margin: 0 0 1.25rem; }
    .panel { background: #fff; border: 1px solid #d9dfd5; border-radius: 1rem; padding: clamp(1rem, 6vw, 2rem); }
    .panel > :first-child { margin-block-start: 0; }
    .panel > :last-child { margin-block-end: 0; }
    h2 { font-size: 1.25rem; margin: 0 0 .75rem; }
    p { margin: 0 0 1rem; overflow-wrap: anywhere; }
    .muted, dt { color: #4c5d53; }
    form { display: grid; gap: .75rem; }
    input, select, button { font: inherit; }
    input, select {
      width: 100%; min-width: 0; min-height: 48px; padding: .6rem .75rem; color: inherit;
      border: 1px solid #6b7c72; border-radius: .5rem; background: #fff;
    }
    button, .actions a, #contact-bot { justify-content: center; cursor: pointer; padding: .5rem .75rem; border-radius: .5rem; }
    .primary { background: #23583f; border: 1px solid #23583f; color: #fff; font-weight: 600; }
    button.secondary { border: 1px solid #a2b3a7; color: #23583f; background: #fff; }
    .actions { display: grid; gap: .5rem; margin-block-start: .75rem; }
    button:disabled { cursor: wait; opacity: .65; }
    :focus-visible { outline: 3px solid #286747; outline-offset: 3px; }
    dl { margin: 0 0 1rem; }
    dd { margin: 0 0 .75rem; overflow-wrap: anywhere; }
    #feedback { margin-block: 1rem 0; min-height: 0; }
    #feedback:empty { margin: 0; }
    #feedback[data-error] { color: #943028; }
    [hidden] { display: none !important; }
  </style>
  <script type="module" src="/account.js"></script>
</head>
<body>
  <main>
    <nav aria-label="Навигация"><a href="${authorPage ? "/account" : "/"}">${authorPage ? "Личный кабинет" : "На главную"}</a></nav>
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
        <h2 tabindex="-1">Вход по почте</h2>
        <p class="muted">Пришлём код на твой адрес. Для входа через Telegram укажи почту связанного кабинета.</p>
        <form id="email-form" method="post">
          <label for="email">Адрес почты</label>
          <input id="email" name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254" required>
          <button class="primary" type="submit">Получить код</button>
          <button id="telegram-login" class="secondary" type="submit">Войти через Telegram</button>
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
        ${authorPage ? '<p><a href="/author/materials">Материалы</a></p><p><a href="/author/funnels">Цепочки бота</a></p><p><a href="/author/clients">Агентские клиенты</a></p><p><a href="/author/support">Поддержка покупателей</a></p>' : ""}
        ${authorPage ? "" : '<nav aria-label="Моё обучение"><a href="/courses/library#courses">Мои курсы</a> · <a href="/courses/library#materials">Мои материалы</a> · <a href="/orders">Покупки</a> · <a href="/club">Клуб</a></nav>'}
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
      <noscript><style>#loading { display: none; }</style><p>Для входа включи JavaScript в браузере.</p></noscript>
    </div>
  </main>
</body>
</html>`;
}
