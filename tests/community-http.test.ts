import { test } from "node:test";
import assert from "node:assert/strict";
import { communitySettings } from "../packages/contracts/community.js";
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
  const { renderSteps } = await import("../apps/web/onboarding.js");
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
  assert.match(html, /Подключён/);
  assert.match(html, /Ты в канале/);
  assert.match(html, /Заявка отправлена/);
  assert.doesNotMatch(html, /Ты в группе/);
});

await test("the onboarding block names the current step and opens it first", async () => {
  const { renderSteps, welcomeSeen } =
    await import("../apps/web/onboarding.js");
  const view = {
    linked: false,
    introduction: { video: "https://example.test/welcome" },
    rows: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        title: "Обсуждение",
        kind: "group",
        state: "preparing",
      },
    ],
  };
  const start = renderSteps(view, { navigation: "/courses/x/navigation" });
  assert.match(start, /Шаг 1 из 3/);
  assert.match(start, /Навигация по курсу/);
  assert.match(start, /data-need-telegram/);
  assert.doesNotMatch(start, /data-invite/);
  assert.match(renderSteps(view, { seen: true }), /Шаг 2 из 3/);
  assert.equal(welcomeSeen("a=1; welcome_seen=club.x", "club"), true);
  assert.equal(welcomeSeen("welcome_seen=club2", "club"), false);
  const done = renderSteps(
    {
      ...view,
      linked: true,
      rows: view.rows.map((r) => ({ ...r, state: "member" })),
    },
    { seen: true, scope: "club" },
  );
  assert.match(done, /О клубе · ещё 2/);
  assert.match(done, /data-about="closed"/);
});

await test("configured community IDs match the lower-case UUIDs in buyer rights", () => {
  const id = "abc123de-3456-4567-89ab-cdef12345678";
  const config = communitySettings.parse({
    targets: [
      {
        id: id.toUpperCase(),
        scope: "course",
        title: "Группа",
        kind: "group",
        chat: "-123",
      },
    ],
  });
  const target = config.targets[0]!;
  assert.equal(target.id, id);
  const accepts = (other: string) =>
    communitySettings.safeParse({
      targets: [target, { ...target, id: other, chat: "-234", scope: "club" }],
    }).success;
  assert.equal(accepts(id.toUpperCase()), false);
  assert.equal(
    communitySettings.safeParse({
      targets: [
        target,
        { ...target, id: "abc123de-3456-4567-89ab-cdef12345679" },
      ],
    }).success,
    true,
  );
});
