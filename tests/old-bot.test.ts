import test from "node:test";
import assert from "node:assert/strict";
import { oldBotRedirect } from "../apps/telegram/update.js";
import { delivery, processUpdate } from "../apps/telegram/delivery.js";

await test("old commands and buttons lead to a neutral new chat entry without repeating any old secret", async () => {
  const peer = { id: 4111, is_bot: false };
  const chat = { id: peer.id, type: "private" };
  const command = (text: string) => ({
    update_id: 100,
    message: { chat, from: peer, text },
  });
  const button = {
    update_id: 101,
    callback_query: {
      id: "old",
      from: peer,
      message: { chat },
      data: "approve:private",
    },
  };
  for (const raw of [command("/help"), command("/start private"), button]) {
    const reply = oldBotRedirect(raw, "studio_club_bot");
    assert.equal(reply?.chat_id, String(peer.id));
    assert.equal(
      reply?.reply_markup.inline_keyboard[0]?.[0]?.url,
      "https://t.me/studio_club_bot?start=transfer",
    );
    assert.doesNotMatch(JSON.stringify(reply), /private|approve|бессрочн/);
  }
  const msg = command("/start private");
  for (const raw of [
    command("hello"),
    { ...msg, message: { ...msg.message, chat: { ...chat, type: "group" } } },
    { ...msg, message: { ...msg.message, from: { ...peer, is_bot: true } } },
    { ...msg, message: { ...msg.message, chat: { ...chat, id: 7000 } } },
    { ...msg, message: { ...msg.message, forward_origin: {} } },
  ]) {
    assert.equal(oldBotRedirect(raw, "studio_club_bot"), null);
  }
  const saved = { ...process.env };
  const fetchBefore = globalThis.fetch;
  try {
    process.env.API_URL = "http://api.test";
    process.env.TELEGRAM_ACCOUNT_URL = "https://example.test/account";
    const welcome = {
      kind: "message",
      text: "Выбери «Войти через Telegram» и подтверди вход здесь.",
    };
    const ordinaryCalls: string[] = [];
    globalThis.fetch = (url) => {
      const address = url instanceof Request ? url.url : url.toString();
      ordinaryCalls.push(address);
      return Promise.resolve(
        Response.json(address.endsWith("/access") ? { active: true } : welcome),
      );
    };
    const ordinary = await processUpdate(command("/start"));
    assert.ok(ordinary && "reply" in ordinary);
    assert.deepEqual(ordinary.reply, { ...welcome, platform: true });
    assert.deepEqual(ordinaryCalls, [
      "http://api.test/api/v1/auth/internal/telegram",
    ]);
    for (const active of [true, false, null]) {
      const calls: unknown[] = [];
      globalThis.fetch = (url, init) => {
        calls.push([url, init?.body]);
        return Promise.resolve(
          active === null
            ? new Response("", { status: 503 })
            : Response.json({ active }),
        );
      };
      const response = await processUpdate(command("/start transfer"));
      assert.deepEqual(calls, [
        [
          new URL("http://api.test/api/v1/auth/internal/telegram/access"),
          JSON.stringify(String(peer.id)),
        ],
      ]);
      assert.ok(
        response && "reply" in response && response.reply.kind === "message",
      );
      assert.ok(response.chat);
      const body = delivery(response.chat, response.reply).body;
      assert.equal(typeof body, "string");
      assert.deepEqual(JSON.parse(body as string), {
        chat_id: String(peer.id),
        text: active
          ? "Доступ к платформе открыт"
          : "Войди на платформу через Telegram",
        entities: [{ type: "bold", offset: 0, length: active ? 25 : 33 }],
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Открыть платформу",
                url: process.env.TELEGRAM_ACCOUNT_URL,
              },
            ],
          ],
        },
      });
    }
  } finally {
    globalThis.fetch = fetchBefore;
    process.env = saved;
  }
});

await test("the previous bot polls only private messages and callbacks, verifies the destination and acknowledges each update", async () => {
  const { redirectDestination, pollRedirects } =
    await import("../apps/telegram/redirect.js");
  const config = {
    bot_id: "1001",
    bot_username: "old_bot",
    destination_id: "1002",
    destination_username: "studio_club_bot",
  };
  assert.throws(() =>
    redirectDestination({ ...config, destination_id: "1001" }),
  );
  assert.throws(() =>
    redirectDestination({ ...config, destination_username: "OLD_bot" }),
  );
  assert.throws(() =>
    redirectDestination({
      ...config,
      destination_username: "user?start=other",
    }),
  );
  const name = redirectDestination(config);
  const methods: string[] = [];
  const replies: { method: string; body: string }[] = [];
  const from = { id: 1101, is_bot: false };
  const chat = { type: "private", id: 1101 };
  const offset = await pollRedirects(
    (method: string, body: string) => {
      methods.push(method);
      if (method === "getUpdates") {
        assert.deepEqual(JSON.parse(body), {
          offset: 2,
          timeout: 20,
          allowed_updates: ["message", "callback_query"],
        });
        return Promise.resolve([
          { update_id: 2, message: { from, chat, text: "/start f_source" } },
          {
            update_id: 3,
            message: { from, chat: { ...chat, type: "group" }, text: "/help" },
          },
          {
            update_id: 4,
            callback_query: {
              id: "ack",
              message: { chat },
              from,
              data: "secret",
            },
          },
        ]);
      }
      replies.push({ method, body });
      return Promise.resolve(true);
    },
    name,
    2,
  );
  for (const { method, body } of replies) {
    const payload = JSON.parse(body) as Record<string, unknown>;
    if (method === "sendMessage") {
      assert.equal(payload.chat_id, "1101");
      assert.doesNotMatch(body, /f_source|secret/);
    } else assert.equal(payload.callback_query_id, "ack");
  }
  assert.equal(offset, 5);
  assert.deepEqual(methods, [
    "getUpdates",
    "sendMessage",
    "sendMessage",
    "answerCallbackQuery",
  ]);
});
