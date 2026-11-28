import { test } from "node:test";
import assert from "node:assert/strict";
import { handleCommunity } from "../apps/server/modules/community/index.js";

await test("only the bot can submit a membership request, and guests cannot read personal steps", async () => {
  const base = "http://localhost";
  assert.equal(
    (
      await handleCommunity(
        new Request(base + "/internal/community/join", { method: "POST" }),
      )
    ).status,
    403,
  );
  assert.equal(
    (await handleCommunity(new Request(base + "/api/v1/community/club")))
      .status,
    401,
  );
});

await test("the onboarding screen separates welcome, observed membership and a pending request", async () => {
  const { renderSteps } = await import("../apps/web/community-page.js");
  const html = renderSteps({
    linked: true,
    introduction: { text: "Добро пожаловать!" },
    rows: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Новости",
        kind: "channel",
        state: "member",
        url: "https://t.me/c/1234/1",
      },
      {
        id: "22222222-2222-4222-8222-222222222222",
        title: "Обсуждение",
        kind: "group",
        state: "requested",
      },
    ],
  });
  assert.match(html, /Добро пожаловать!/);
  assert.match(html, /Telegram подключён/);
  assert.match(html, /Вы в канале/);
  assert.match(html, /Заявка отправлена/);
  assert.doesNotMatch(html, /Вы в группе/);
});
