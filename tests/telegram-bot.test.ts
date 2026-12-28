import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { readUpdate } from "../apps/telegram/update.js";
import {
  publishAbout,
  publishCommands,
  publishNotice,
} from "../apps/telegram/notice.js";
import { funnelMessage, processUpdate } from "../apps/telegram/delivery.js";
import {
  botAbout,
  funnelEvent,
  startNotice,
} from "../packages/contracts/funnels.js";
import { telegramEvent } from "../packages/contracts/telegram.js";
const message = {
  chat: { type: "private", id: 123 },
  from: { id: 123, is_bot: false },
  text: "/start",
};
await test("a real private sender can request the free file without a cabinet", () => {
  assert.deepEqual(readUpdate({ update_id: 42, message }), {
    updateId: 42,
    telegramId: "123",
    action: "material",
  });
  assert.equal(
    readUpdate({
      update_id: 42,
      message: { ...message, chat: { type: "group", id: -123 } },
    }),
    null,
  );
});

await test("callbacks accept only an explicit decision by the same private sender", () => {
  const id = "533493d4-9708-4cf8-8026-080b395010ba";
  const callback = {
    id: "callback",
    message: { chat: message.chat },
    from: message.from,
    data: "approve:" + id,
  };
  assert.deepEqual(readUpdate({ update_id: 43, callback_query: callback }), {
    updateId: 43,
    telegramId: "123",
    action: "approve",
    attemptId: id,
  });
  assert.equal(
    readUpdate({
      update_id: 44,
      callback_query: { ...callback, data: "material:" + id },
    }),
    null,
  );
  assert.equal(
    readUpdate({
      update_id: 45,
      callback_query: { ...callback, from: { id: 456, is_bot: false } },
    }),
    null,
  );
});

await test("forwarding a sign-in prompt does not transfer the decision", () => {
  for (const forward_origin of [false, null, { type: "user" }]) {
    const forwarded = {
      from: message.from,
      chat: message.chat,
      forward_origin,
    };
    assert.equal(
      readUpdate({
        update_id: 47,
        callback_query: {
          id: "forwarded",
          message: forwarded,
          from: message.from,
          data: "approve:533493d4-9708-4cf8-8026-080b395010ba",
        },
      }),
      null,
    );
    assert.equal(
      readUpdate({
        update_id: 48,
        message: {
          ...message,
          forward_origin,
          text: "/start " + "a".repeat(32),
        },
      }),
      null,
    );
  }
});

await test("the bot rejects an absent or unsafe cabinet address before processing updates", async () => {
  const { cabinetAddress } = await import("../apps/telegram/delivery.js");
  for (const address of [
    undefined,
    "",
    "invalid",
    "file:///account",
    "https://a:b@example.test/account",
  ]) {
    assert.throws(() => cabinetAddress(address));
  }
  assert.equal(
    cabinetAddress("https://study.example.test/account").host,
    "study.example.test",
  );
});

await test("a private sign-in prompt names the site and action without a number or ID", async (t) => {
  const prior = process.env.TELEGRAM_ACCOUNT_URL;
  process.env.TELEGRAM_ACCOUNT_URL = "https://study.example.test/account";
  t.after(() => {
    if (prior === undefined) delete process.env.TELEGRAM_ACCOUNT_URL;
    else process.env.TELEGRAM_ACCOUNT_URL = prior;
  });
  const { delivery } = await import("../apps/telegram/delivery.js");
  const { body } = delivery("123", {
    kind: "prompt",
    purpose: "login",
    attemptId: "533493d4-9708-4cf8-8026-080b395010ba",
  });
  assert.ok(typeof body === "string");
  const text = (JSON.parse(body) as { text: string }).text;
  assert.match(text, /study\.example\.test/);
  assert.match(text, /вход/);
  assert.doesNotMatch(text, /533493d4|123|номер/);
  assert.match(text, /Если это не ты/);
  const material = delivery("123", { kind: "material" });
  assert.ok(material.body instanceof FormData);
  const caption = material.body.get("caption");
  assert.ok(typeof caption === "string");
  assert.doesNotMatch(caption, /подтверди почту/);
});

await test("the chat names the browser that asks for access and lets the person take it back", async () => {
  const { delivery } = await import("../apps/telegram/delivery.js");
  const attemptId = "533493d4-9708-4cf8-8026-080b395010ba";
  const read = (reply: Parameters<typeof delivery>[1]) => {
    const { body } = delivery("123", reply);
    assert.ok(typeof body === "string");
    return body;
  };
  assert.match(
    read({
      kind: "prompt",
      purpose: "login",
      attemptId,
      device: "Chrome, Windows",
    }),
    /Chrome, Windows.*получит доступ/,
  );
  const approved = { kind: "message", text: "Подтверждено." } as const;
  const undo = read({
    ...approved,
    device: "Safari, iPhone",
    revoke: attemptId,
  });
  assert.match(undo, /Safari, iPhone/);
  assert.match(undo, /"text":"Это не я","callback_data":"revoke:533493d4/);
  assert.doesNotMatch(read(approved), /Это не я/);
  assert.deepEqual(
    readUpdate({
      update_id: 46,
      callback_query: {
        id: "callback",
        message: { chat: message.chat },
        from: message.from,
        data: "revoke:" + attemptId,
      },
    }),
    { updateId: 46, telegramId: "123", action: "revoke", attemptId },
  );
});

await test("a browser is named in words the person knows", async () => {
  const { deviceName } =
    await import("../apps/server/modules/identity/device.js");
  const webkit = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
  const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0";
  for (const [agent, name] of [
    [
      `Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) ${webkit} Version/18.5 Mobile/15E148 Safari/604.1`,
      "Safari, iPhone",
    ],
    [
      `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${webkit} Version/18.5 Safari/605.1.15`,
      "Safari, Mac или iPad",
    ],
    [
      `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${chrome} Safari/537.36`,
      "Chrome, Mac",
    ],
    [
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} YaBrowser/25.8.0.0 Safari/537.36`,
      "Яндекс Браузер, Windows",
    ],
    [
      `Mozilla/5.0 (Linux; Android 10; K) ${chrome} Mobile Safari/537.36`,
      "Chrome, Android",
    ],
    ["<b>Мой банк</b>", null],
    [null, null],
  ] as const)
    assert.equal(deviceName(agent), name);
});

await test("the private chat identifies the contact change being confirmed", async () => {
  const { botReply } = await import("../packages/contracts/telegram.js");
  const { delivery } = await import("../apps/telegram/delivery.js");
  for (const [purpose, expected] of [
    ["change-current", "смену почты"],
    ["change-next", "замену Telegram"],
  ] as const) {
    const reply = botReply.parse({
      kind: "prompt",
      purpose,
      attemptId: "533493d4-9708-4cf8-8026-080b395010ba",
    });
    const { body } = delivery("123", reply);
    assert.ok(typeof body === "string" && body.includes(expected));
  }
});

await test("a marked start link preserves its source and cannot be forwarded", () => {
  const marked = { ...message, text: "/start f_video_demo" };
  assert.deepEqual(readUpdate({ update_id: 46, message: marked }), {
    updateId: 46,
    telegramId: "123",
    action: "entry",
    source: "video_demo",
  });
  assert.equal(
    readUpdate({ update_id: 47, message: { ...marked, forward_origin: {} } }),
    null,
  );
});

await test("marked and ordinary entries preserve the Telegram message time", () => {
  const messageDate = 1735689600;
  for (const [text, action, contract] of [
    ["/start", "material", telegramEvent],
    ["/start f_video_demo", "entry", funnelEvent],
  ] as const) {
    const base = { updateId: 48, telegramId: "123", action };
    const expected =
      action === "entry" ? { ...base, source: "video_demo" } : base;
    const entry = readUpdate({
      update_id: 48,
      message: { ...message, text, date: messageDate },
    });
    assert.deepEqual(entry, { ...expected, messageDate });
    assert.deepEqual(contract.parse(entry), entry);
    assert.deepEqual(contract.parse(expected), expected);
  }
});

await test("entries reject message times outside the Unix seconds range", () => {
  for (const date of [null, "1735689600", 0, -1, 1.5, 253402300800]) {
    for (const text of ["/start", "/start f_video_demo"])
      assert.equal(
        readUpdate({ update_id: 48, message: { ...message, text, date } }),
        null,
      );
    const base = { updateId: 48, telegramId: "123", messageDate: date };
    assert.equal(
      telegramEvent.safeParse({ ...base, action: "material" }).success,
      false,
    );
    assert.equal(
      funnelEvent.safeParse({ ...base, action: "entry", source: "video_demo" })
        .success,
      false,
    );
  }
});

await test("workshop requests need a private chat, no cabinet or email", () => {
  const request = { ...message, text: "/start workshop" };
  assert.deepEqual(readUpdate({ update_id: 128, message: request }), {
    updateId: 128,
    telegramId: "123",
    action: "workshop",
  });
  assert.equal(
    readUpdate({ update_id: 129, message: { ...request, forward_origin: {} } }),
    null,
  );
});
await test("newsletter opt-in is an explicit private command, separate from a material request", () => {
  const event = readUpdate({
    update_id: 77,
    message: { ...message, text: "/subscribe" },
  });
  assert.deepEqual(event, {
    action: "subscribe",
    telegramId: "123",
    updateId: 77,
  });
  assert.ok(funnelEvent.safeParse(event).success);
});

await test("a menu command opens its entry without a consent and the menu is set only when it differs", async () => {
  const event = readUpdate({
    update_id: 78,
    message: { ...message, text: "/models", date: 1735689600 },
  });
  assert.deepEqual(event, {
    action: "entry",
    source: "models",
    telegramId: "123",
    updateId: 78,
  });
  assert.ok(funnelEvent.safeParse(event).success);
  const calls: [string, string][] = [];
  let shown: unknown = [];
  const telegram = (method: string, body: string) => {
    calls.push([method, body]);
    if (method === "setMyCommands")
      shown = (JSON.parse(body) as { commands: unknown }).commands;
    return Promise.resolve(method === "getMyCommands" ? shown : true);
  };
  await publishCommands(telegram);
  await publishCommands(telegram);
  assert.deepEqual(
    calls.map(([method]) => method),
    ["getMyCommands", "setMyCommands", "getMyCommands"],
  );
  assert.match(calls[1]![1], /"command":"models"/);
  await publishCommands(() => Promise.reject(new Error("offline")));
});

await test("the profile text names the channel and is written only when it differs", async () => {
  assert.ok(botAbout.length <= 120 && botAbout.includes("@sachkov_blog"));
  const calls: [string, string][] = [];
  let shown = "";
  const telegram = (method: string, body: string) => {
    calls.push([method, body]);
    if (method === "setMyShortDescription")
      shown = (JSON.parse(body) as { short_description: string })
        .short_description;
    return Promise.resolve(
      method === "getMyShortDescription" ? { short_description: shown } : true,
    );
  };
  await publishAbout(telegram);
  await publishAbout(telegram);
  assert.equal(shown, botAbout);
  assert.deepEqual(
    calls.map(([method]) => method),
    ["getMyShortDescription", "setMyShortDescription", "getMyShortDescription"],
  );
  await publishAbout(() => Promise.reject(new Error("offline")));
});

await test("the start notice fits Telegram and is replaced only when it differs", async () => {
  assert.ok(startNotice.text.length <= 512);
  const calls: string[] = [];
  const telegram = (description: string) => (method: string) => {
    calls.push(method);
    return Promise.resolve(
      method === "getMyDescription" ? { description } : true,
    );
  };
  const before = Math.floor(Date.now() / 1000);
  assert.ok((await publishNotice(telegram("Другой текст")))! >= before);
  assert.deepEqual(calls.splice(0), ["getMyDescription", "setMyDescription"]);
  // A restart does not know how long the text has been there.
  assert.ok((await publishNotice(telegram(startNotice.text)))! >= before);
  assert.equal(await publishNotice(telegram(startNotice.text), 7), 7);
  assert.deepEqual(calls, ["getMyDescription", "getMyDescription"]);
  assert.ok((await publishNotice(telegram("Чужая правка"), 7))! >= before);
  const offline = () => Promise.reject(new Error("offline"));
  assert.equal(await publishNotice(offline), undefined);
  assert.equal(await publishNotice(offline, 7), 7);
});

await test("only an entry sent after the notice appeared carries it", async (t) => {
  const sent: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", (url: URL, { body }: { body: string }) => {
    if (url.pathname.endsWith("/event"))
      sent.push(JSON.parse(body) as Record<string, unknown>);
    return Promise.resolve(Response.json({ place: "none" }));
  });
  process.env.API_URL = "http://127.0.0.1:1";
  t.after(() => delete process.env.API_URL);
  const entry = (text: string, date?: number) => ({
    update_id: 90,
    message: { ...message, text, date },
  });
  for (const [raw, since] of [
    [entry("/start f_video_demo", 101), 100],
    [entry("/start f_video_demo", 100), 100],
    [entry("/start f_video_demo"), 0],
    [entry("/start f_video_demo", 101), undefined],
    [entry("/subscribe", 101), 100],
  ] as const)
    await processUpdate(raw, since);
  assert.deepEqual(
    sent.map(({ notice }) => notice),
    [startNotice.edition, undefined, undefined, undefined, undefined],
  );
});

await test("the waitlist opens by a command or a tagged link, and only a tap joins it", () => {
  const read = (text: string) =>
    readUpdate({ update_id: 79, message: { ...message, text } });
  const open = {
    updateId: 79,
    telegramId: "123",
    action: "waitlist",
    step: "open",
  };
  assert.deepEqual(read("/waitlist"), open);
  assert.deepEqual(read("/start waitlist"), open);
  assert.deepEqual(read("/start w_video"), { ...open, source: "video" });
  assert.equal(read("/start w_" + "a".repeat(40)), null);
  const button = funnelMessage({
    id: randomUUID(),
    chat: "123",
    text: "Лист ожидания",
    waitlist: {
      step: "join",
      label: "Записаться",
      edition: 1,
      source: "video",
    },
  });
  const { reply_markup: markup } = JSON.parse(button.body as string) as {
    reply_markup: { inline_keyboard: { callback_data: string }[][] };
  };
  const data = markup.inline_keyboard[0]![0]!.callback_data;
  assert.ok(Buffer.byteLength(data) <= 64);
  const tap = (value: string) =>
    readUpdate({
      update_id: 80,
      callback_query: {
        id: "tap",
        from: message.from,
        message: { chat: message.chat },
        data: value,
      },
    });
  assert.deepEqual(tap(data), {
    updateId: 80,
    telegramId: "123",
    action: "waitlist",
    step: "join",
    edition: 1,
    source: "video",
  });
  assert.equal(tap("w:open:1:"), null);
  assert.equal(tap("w:join:1:Видео"), null);
});
