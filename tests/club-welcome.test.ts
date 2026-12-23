import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  clubLetter,
  clubWelcome,
} from "../apps/server/modules/commerce/welcome.js";
import { delivery, processUpdate } from "../apps/telegram/delivery.js";
import { funnelDelivery } from "../packages/contracts/funnels.js";

function env(t: TestContext, name: string, value: string) {
  const previous = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}
const term = { lifetime: false, expires: new Date("2099-03-10T12:00:00Z") };
const invite = "https://t.me/+PersonalInvite";
const chat = { title: "Обсуждение", kind: "group", invite } as const;
const accepted = (message: ReturnType<typeof clubWelcome>) =>
  funnelDelivery.parse({
    id: "00000000-0000-4000-8000-000000000068",
    chat: "100",
    ...message,
  });

await test("a new member gets the term, the author's greeting and a personal invitation", (t) => {
  env(t, "BANK_PUBLIC_ORIGIN", "https://study.example.test");
  const message = clubWelcome({
    renewed: false,
    term,
    chats: [chat],
    complete: true,
    introduction: { text: "Рад видеть!" },
  });
  assert.match(
    message.text,
    /^Ты в клубе\. Доступ до 10 марта 2099\.\n\nРад видеть!/,
  );
  assert.deepEqual(message.buttons, [
    { label: "Вступить в сообщество", url: invite },
    { label: "Открыть платформу", url: "https://study.example.test/" },
  ]);
  accepted(message);
});

await test("a member already in the chat is told about the new term only", (t) => {
  env(t, "BANK_PUBLIC_ORIGIN", "https://study.example.test");
  const message = clubWelcome({
    renewed: true,
    term,
    chats: [{ title: "Обсуждение", kind: "group" }],
    complete: true,
    introduction: { text: "Рад видеть!" },
  });
  assert.equal(message.text, "Клуб оплачен. Доступ до 10 марта 2099.");
  assert.equal(message.buttons.length, 1);
});

await test("an unavailable chat leaves the way through the platform, many chats fit the message", (t) => {
  env(t, "BANK_PUBLIC_ORIGIN", "https://study.example.test");
  const base = { renewed: false, term: { lifetime: true, expires: null } };
  assert.match(
    clubWelcome({ ...base, chats: [], complete: false }).text,
    /бессрочный\.\n\nВступить в сообщество можно на главной/,
  );
  const greeting = clubWelcome({
    ...base,
    chats: [],
    complete: true,
    introduction: { text: "я" + "👋".repeat(3000) },
  });
  assert.doesNotThrow(() => encodeURIComponent(greeting.text));
  accepted(greeting);
  const long = { ...chat, title: "Обсуждение ".repeat(18) };
  const crowded = clubWelcome({
    ...base,
    chats: Array.from({ length: 9 }, () => long),
    complete: true,
  });
  assert.equal(crowded.buttons.length, 8);
  accepted(crowded);
});

await test("the letter leads to the first steps, a continuation to the platform", (t) => {
  env(t, "BANK_PUBLIC_ORIGIN", "https://study.example.test");
  const first = clubLetter("order", false, term);
  assert.equal(first.subject, "Ты в клубе");
  assert.match(first.text, /https:\/\/study\.example\.test\/orders\/order/);
  assert.match(first.text, /до 10 марта 2099/);
  const lifetime = clubLetter("order", true, { lifetime: true, expires: null });
  assert.equal(lifetime.subject, "Клуб оплачен");
  assert.doesNotMatch(lifetime.text, /автопродление/);
});

await test("the public club link of the bot opens the club page for a newcomer and the platform for a member", async (t) => {
  env(t, "TELEGRAM_ACCOUNT_URL", "https://study.example.test/account");
  env(t, "API_URL", "http://api.invalid");
  let active = false;
  t.mock.method(globalThis, "fetch", (url: URL | string) => {
    assert.equal(
      new URL(url).pathname,
      "/api/v1/auth/internal/telegram/access",
    );
    return Promise.resolve(Response.json({ active }));
  });
  const button = async (type = "private") => {
    const result = await processUpdate({
      update_id: 1,
      message: {
        chat: { type, id: 123 },
        from: { id: 123, is_bot: false },
        text: "/start club",
      },
    });
    if (!result || !("reply" in result) || !result.chat) return null;
    const { body } = delivery(result.chat, result.reply);
    if (typeof body !== "string") assert.fail("Expected JSON message");
    const { reply_markup } = JSON.parse(body) as {
      reply_markup: { inline_keyboard: { url: string }[][] };
    };
    return reply_markup.inline_keyboard[0]?.[0]?.url;
  };
  assert.equal(await button(), "https://study.example.test/join?source=bot");
  active = true;
  assert.equal(await button(), "https://study.example.test/account");
  assert.equal(await button("group"), null);
});
