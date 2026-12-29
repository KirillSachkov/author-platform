import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  clubLetter,
  clubWelcome,
  communityAnswer,
  communityReminder,
  reminderLetter,
} from "../apps/server/modules/commerce/welcome.js";
import {
  communityOperation,
  TelegramRefusal,
} from "../apps/telegram/community.js";
import { delivery, processUpdate } from "../apps/telegram/delivery.js";
import { letterText } from "../apps/server/modules/identity/letter.js";
import { clubWindow } from "../apps/web/club-window.js";
import { communityInvitation } from "../packages/contracts/community.js";
import { funnelDelivery } from "../packages/contracts/funnels.js";

function env(t: TestContext, values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
}
const site = (t: TestContext) =>
  env(t, {
    BANK_PUBLIC_ORIGIN: "https://study.example.test",
    TELEGRAM_BOT_USERNAME: "study_example_bot",
  });
const term = { lifetime: false, expires: new Date("2099-03-10T12:00:00Z") };
const invite = "https://t.me/+PersonalInvite";
const id = "00000000-0000-4000-8000-000000000040";
const chat = { id, title: "Обсуждение", invite };
const accepted = (message: ReturnType<typeof clubWelcome>) =>
  funnelDelivery.parse({
    id: "00000000-0000-4000-8000-000000000068",
    chat: "100",
    ...message,
  });

await test("a new member gets the term, the author's greeting and a personal invitation", (t) => {
  site(t);
  const message = clubWelcome({
    renewed: false,
    term,
    chats: [chat],
    complete: true,
    introduction: { text: "Рад видеть!" },
  });
  assert.match(
    message.text,
    /^<b>Добро пожаловать в клуб!<\/b>\n\nДоступ до 10 марта 2099\.\n\n<blockquote>Рад видеть!<\/blockquote>/,
  );
  assert.deepEqual(message.buttons, [
    { label: "Вступить в сообщество", url: invite },
    { label: "Открыть платформу", url: "https://study.example.test/" },
  ]);
  accepted(message);
  const renewal = clubWelcome({
    renewed: true,
    term,
    chats: [{ id, title: "Обсуждение" }],
    complete: true,
    introduction: { text: "Рад видеть!" },
  });
  assert.equal(renewal.text, "<b>Клуб оплачен</b>\n\nДоступ до 10 марта 2099.");
});

await test("a silent chat leaves the way through the platform, many chats fit the message", (t) => {
  site(t);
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
  // Half of an emoji cannot be sent.
  assert.doesNotThrow(() => encodeURIComponent(greeting.text));
  accepted(greeting);
  const long = { id, invite, title: "Обсуждение ".repeat(18) };
  const crowded = clubWelcome({
    ...base,
    chats: Array.from({ length: 9 }, () => long),
    complete: true,
  });
  assert.equal(crowded.buttons.length, 8);
  // The author's video never takes the place of an invitation.
  const video = "https://video.example.test/hello";
  const greeted = (count: number) =>
    clubWelcome({
      ...base,
      chats: Array.from({ length: count }, () => long),
      complete: true,
      introduction: { video },
    });
  const roomy = greeted(6);
  assert.ok(roomy.buttons.some(({ url }) => url === video));
  assert.equal(roomy.buttons.filter(({ url }) => url === invite).length, 6);
  const full = greeted(7);
  assert.equal(full.buttons.filter(({ url }) => url === invite).length, 7);
  assert.ok(full.text.includes(video));
  accepted(crowded);
});

await test("the letter to a buyer without Telegram leads to the platform, to linking and to the bot", (t) => {
  site(t);
  const bot = "https://t.me/study_example_bot?start=community";
  const connect =
    "https://study.example.test/account?connect=telegram#connect-telegram";
  const input = { order: "order", term, community: true };
  const first = clubLetter({ ...input, renewed: false, linked: false });
  assert.equal(first.subject, "Добро пожаловать в клуб");
  for (const link of ["https://study.example.test/", connect, bot])
    assert.ok(letterText(first).includes(link), link);
  const linked = letterText(
    clubLetter({ ...input, renewed: false, linked: true }),
  );
  assert.ok(linked.includes(bot) && !linked.includes(connect));
  const renewal = clubLetter({ ...input, renewed: true, linked: false });
  assert.equal(renewal.subject, "Клуб оплачен");
  assert.ok(!letterText(renewal).includes(bot));
  // The bot of a linked buyer has been stopped: linking again would not help.
  const stopped = letterText(reminderLetter(true));
  assert.ok(stopped.includes(bot) && !stopped.includes(connect));
  const reminder = letterText(reminderLetter(false));
  for (const link of [connect, bot]) assert.ok(reminder.includes(link));
  assert.match(reminder, /не больше 7 раз/);
});

await test("the link of a letter is answered with an invitation, a stranger is led to the cabinet", async (t) => {
  site(t);
  env(t, {
    API_URL: "http://api.invalid",
    TELEGRAM_INTERNAL_SECRET: "synthetic",
  });
  let answer = communityAnswer({ chats: [chat], complete: true });
  let broken = false;
  t.mock.method(globalThis, "fetch", (url: URL | string) => {
    assert.equal(new URL(url).pathname, "/internal/community/invitation");
    return broken
      ? Promise.reject(new Error("offline"))
      : Promise.resolve(Response.json(communityInvitation.parse(answer)));
  });
  const reply = async (type = "private") => {
    const result = await processUpdate({
      update_id: 1,
      message: {
        chat: { type, id: 123 },
        from: { id: 123, is_bot: false },
        text: "/start community",
      },
    });
    if (!result || !("reply" in result) || !result.chat) return null;
    const { body } = delivery(result.chat, result.reply);
    if (typeof body !== "string") assert.fail("Expected JSON message");
    return JSON.parse(body) as {
      text: string;
      reply_markup?: { inline_keyboard: { url: string }[][] };
    };
  };
  const first = await reply();
  assert.equal(first?.reply_markup?.inline_keyboard[0]?.[0]?.url, invite);
  answer = communityAnswer("unlinked");
  const stranger = await reply();
  assert.match(
    stranger?.text ?? "",
    /ещё не подключён[^]*по почте, на которую пришло письмо/,
  );
  assert.match(
    stranger?.reply_markup?.inline_keyboard[0]?.[0]?.url ?? "",
    /connect=telegram/,
  );
  // The club has ended, or another cabinet of the same person holds it.
  answer = communityAnswer("no-club");
  const other = await reply();
  assert.match(
    other?.text ?? "",
    /Если покупал по почте, войди на сайт по ней/,
  );
  assert.deepEqual(
    other?.reply_markup?.inline_keyboard.map(
      ([button]) => new URL(button!.url).pathname,
    ),
    ["/account", "/club"],
  );
  broken = true;
  const silent = await reply();
  assert.match(silent?.text ?? "", /ещё раз через минуту/);
  assert.equal(silent?.reply_markup, undefined);
  // A group never gets a personal invitation.
  assert.equal(await reply("group"), null);
});

await test("the answer names a member and a chat that has not answered", (t) => {
  site(t);
  const open = "https://t.me/c/3802/1";
  const member = communityAnswer({
    chats: [{ id, title: "Обсуждение", open }],
    complete: true,
  });
  assert.match(member.text, /^<b>Ты уже в сообществе клуба<\/b>/);
  assert.equal(member.buttons[0]?.url, open);
  assert.match(
    communityAnswer({ chats: [], complete: false }).text,
    /Попробуй ещё раз через минуту/,
  );
  accepted(communityReminder({ chats: [chat], complete: true }));
});

await test("the bot greets by name only a person who is in the group", async () => {
  const sent: Record<string, unknown>[] = [];
  let status = "member";
  let accepts = true;
  let failure: Error | undefined;
  const call = (method: string, body: Record<string, unknown>) => {
    if (method === "getChatMember")
      return Promise.resolve({ status, user: { first_name: "Мария 🌿" } });
    assert.equal(method, "sendMessage");
    if (failure) return Promise.reject(failure);
    sent.push(body);
    return Promise.resolve(accepts ? { message_id: 5 } : Symbol("rejected"));
  };
  const greet = () =>
    communityOperation(call, "100", {
      action: "greet",
      chat: "-1003802",
      person: "200",
    });
  assert.deepEqual(await greet(), { state: "member", greeted: true });
  const [message] = sent as {
    text: string;
    entities: { offset: number; length: number }[];
  }[];
  assert.equal(message?.text, "Привет, Мария 🌿!\nДобро пожаловать в клуб.");
  const [mention, bold] = message.entities;
  assert.equal(
    message.text.substr(mention!.offset, mention!.length),
    "Мария 🌿",
  );
  assert.equal(
    message.text.substr(bold!.offset, bold!.length),
    "Добро пожаловать в клуб.",
  );
  accepts = false;
  assert.deepEqual(await greet(), { state: "member", greeted: false });
  // Too many messages: Telegram refused, so the greeting may be repeated.
  failure = new TelegramRefusal();
  assert.deepEqual(await greet(), { state: "member", greeted: false });
  failure = new Error("lost");
  await assert.rejects(greet());
  failure = undefined;
  status = "left";
  assert.deepEqual(await greet(), { state: "outside" });
  assert.equal(sent.length, 2);
});

await test("the window offers the one step that is left and disappears after it", () => {
  const row = {
    id,
    kind: "group" as const,
    title: "Клубная группа",
  };
  const view = (
    linked: boolean,
    state?: "outside" | "member" | "unavailable" | "preparing",
  ) =>
    clubWindow({
      linked,
      introduction: null,
      rows: state ? [{ ...row, state }] : [],
    });
  assert.match(
    view(false, "preparing") ?? "",
    /href="\/account\?connect=telegram/,
  );
  assert.match(view(true, "outside") ?? "", /data-window-join="0{8}-/);
  assert.equal(view(true, "member"), null);
  assert.equal(view(false), null);
  // Nothing is known about the membership.
  assert.equal(view(true, "unavailable"), undefined);
});
