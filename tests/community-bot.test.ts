import { test } from "node:test";
import assert from "node:assert/strict";
import { observeCommunity } from "../apps/telegram/community.js";

await test("a channel member and a group applicant have independent observed states", async () => {
  const call = (_method: string, body: Record<string, unknown>) => {
    if (body.user_id === "100")
      return Promise.resolve({
        status: "administrator",
        can_invite_users: true,
      });
    return Promise.resolve({
      status: body.chat_id === "-11" ? "member" : "left",
    });
  };
  assert.equal(await observeCommunity(call, "100", "-11", "200"), "member");
  assert.equal(await observeCommunity(call, "100", "-12", "200"), "outside");
});

await test("a moderator restriction and lost bot permissions never issue an invitation", async () => {
  const { communityOperation } = await import("../apps/telegram/community.js");
  for (const canInvite of [true, false]) {
    const methods: string[] = [];
    const call = (method: string, body: Record<string, unknown>) => {
      methods.push(method);
      return Promise.resolve(
        body.user_id === "100"
          ? { status: "administrator", can_invite_users: canInvite }
          : { status: "kicked" },
      );
    };
    const result = await communityOperation(call, "100", {
      action: "invite",
      chat: "-12",
      person: "200",
      expires: 2100000000,
    });
    assert.equal(result.state, canInvite ? "restricted" : "unavailable");
    assert.ok(methods.every((method) => method === "getChatMember"));
  }
});

await test("withdrawn Telegram application leaves the invitation available", async () => {
  const { communityOperation } = await import("../apps/telegram/community.js");
  const result = await communityOperation(() => Promise.resolve(false), "100", {
    action: "approve",
    chat: "-12",
    person: "200",
    expires: 2100000000,
  });
  assert.equal(result.state, "outside");
});

await test("repeat removal observes an already absent recipient without a second kick", async () => {
  const { communityOperation } = await import("../apps/telegram/community.js");
  let member = true;
  let removals = 0;
  const call = (method: string, body: Record<string, unknown>) => {
    if (method === "unbanChatMember") {
      member = false;
      removals++;
      return Promise.resolve(true);
    }
    return Promise.resolve(
      body.user_id === "100"
        ? { status: "administrator", can_invite_users: true }
        : { status: member ? "member" : "left" },
    );
  };
  const command = { action: "remove" as const, chat: "-10038", person: "210" };
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await communityOperation(call, "100", command)).state,
      "outside",
    );
  assert.equal(removals, 1);
});
