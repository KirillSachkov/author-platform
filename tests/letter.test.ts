import assert from "node:assert/strict";
import { test } from "node:test";
import {
  letterHtml,
  letterText,
  type Letter,
} from "../apps/server/modules/identity/letter.js";
import { delivery } from "../apps/telegram/delivery.js";
import {
  botMessage,
  formatTelegram,
  rich,
} from "../packages/contracts/telegram-format.js";

const url = "https://study.example.test/orders/1?a=1&b=2";
const letter: Letter = {
  subject: "Покупка доступна",
  parts: [
    'Курс <script>alert("1")</script> & «друзья»',
    { code: "048213" },
    { button: { label: "Открыть <программу>", url } },
    { steps: [{ text: "Войди", link: { label: "Войти", url } }] },
    { links: [{ label: "Заказ", url }] },
    { note: "Действует 5 минут" },
  ],
};

await test("a letter keeps the code whole and shows somebody's words as text", () => {
  const html = letterHtml(letter);
  // Copied by one tap or found by a mail client only when nothing divides the digits.
  assert.match(html, /<strong [^>]*font-weight:700[^>]*>048213<\/strong>/);
  assert.ok(!html.includes("<script>") && !html.includes("<программу>"));
  assert.ok(html.includes("Курс &lt;script&gt;alert(&quot;1&quot;)"));
  // The preview in the list of letters never ends with half of an emoji.
  const long = letterHtml({ subject: "Тема", parts: ["я" + "👋".repeat(99)] });
  assert.doesNotThrow(() => encodeURIComponent(long));
  const links = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(links, Array(3).fill(url.replace("&", "&amp;")));
});

await test("a mail client without HTML gets the same code and links", () => {
  assert.equal(
    letterText(letter),
    [
      "Покупка доступна",
      'Курс <script>alert("1")</script> & «друзья»',
      "Код: 048213",
      "Открыть <программу>: " + url,
      "1. Войди\nВойти: " + url,
      "Заказ: " + url,
      "Действует 5 минут",
    ].join("\n\n"),
  );
});

await test("a bot message has a bold heading, and a name with tags stays a name", () => {
  const name = "<b>Курс</b> & «друзья»";
  const message = botMessage(
    name,
    [[rich`Для <b>${name}</b>`, rich`${2} места`], "", undefined],
    [
      { label: "Открыть", url },
      // Telegram refuses the whole message with such a button.
      { label: "Стенд", url: "http://127.0.0.1:8080/" },
    ],
  );
  assert.deepEqual(message.buttons, [{ label: "Открыть", url }]);
  assert.deepEqual(formatTelegram(message.text), {
    text: `${name}\n\nДля ${name}\n2 места\n\nСтенд: http://127.0.0.1:8080/`,
    entities: [
      { type: "bold", offset: 0, length: name.length },
      { type: "bold", offset: name.length + 6, length: name.length },
    ],
  });
});

await test("a sign-in answer has a heading and leads to the cabinet by a button", (t) => {
  const prior = process.env.TELEGRAM_ACCOUNT_URL;
  process.env.TELEGRAM_ACCOUNT_URL = "https://study.example.test/account";
  t.after(() => {
    if (prior === undefined) delete process.env.TELEGRAM_ACCOUNT_URL;
    else process.env.TELEGRAM_ACCOUNT_URL = prior;
  });
  const read = (reply: Parameters<typeof delivery>[1]) =>
    JSON.parse(delivery("123", reply).body as string) as {
      text: string;
      entities: unknown[];
      reply_markup: { inline_keyboard: unknown };
    };
  const revoke = "533493d4-9708-4cf8-8026-080b395010ba";
  const done = read({
    kind: "message",
    text: "Подтверждено. Вернись в исходную вкладку.",
    device: "Chrome, Mac",
    revoke,
  });
  assert.equal(
    done.text,
    "Подтверждено\n\nВернись в исходную вкладку.\n\nБраузер: Chrome, Mac\n\nЕсли запрос начал не ты, нажми «Это не я».",
  );
  assert.deepEqual(done.entities[0], { type: "bold", offset: 0, length: 12 });
  assert.deepEqual(done.reply_markup.inline_keyboard, [
    [{ text: "Открыть кабинет", url: "https://study.example.test/account" }],
    [{ text: "Это не я", callback_data: "revoke:" + revoke }],
  ]);
  const single = read({ kind: "message", text: "Запрос отменён." });
  assert.equal(single.text, "Запрос отменён");
});
