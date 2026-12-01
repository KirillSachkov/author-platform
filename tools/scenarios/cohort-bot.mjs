import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { communityOperation } from "../../dist/apps/telegram/community.js";
import {
  processCommunityRequest,
  processManagedMembership,
} from "../../dist/apps/server/modules/community/index.js";

// Only Telegram's remote API is simulated. The application owns admission and removal.
export async function cohortBot(operation, initialMembers = []) {
  const members = new Set(initialMembers),
    removals = [];
  let update = 20000;
  async function call(method, { chat_id: chat, user_id: person }) {
    const key = chat + "/" + person;
    switch (method) {
      case "getChatMember":
        return person === "100"
          ? { status: "administrator", can_invite_users: true }
          : { status: members.has(key) ? "member" : "left" };
      case "createChatInviteLink":
        return { invite_link: "https://t.me/+" + randomUUID() };
      case "approveChatJoinRequest":
        members.add(key);
        return true;
      case "unbanChatMember":
        removals.push(key);
        members.delete(key);
        return true;
      default:
        throw Error("Unexpected synthetic Telegram method");
    }
  }
  const server = createServer(async (req, res) => {
    try {
      assert.equal(
        req.headers.authorization,
        "Bearer " + process.env.TELEGRAM_INTERNAL_SECRET,
      );
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      res.end(
        JSON.stringify(
          await communityOperation(
            call,
            "100",
            JSON.parse(Buffer.concat(chunks)),
          ),
        ),
      );
    } catch {
      res.writeHead(503).end();
    }
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  process.env.SCENARIO_COMMUNITY_PORT = String(server.address().port);
  async function event(body) {
    const response = await fetch(
      process.env.API_URL + "/internal/community/join",
      {
        method: "POST",
        headers: {
          authorization: "Bearer " + process.env.TELEGRAM_INTERNAL_SECRET,
          "content-type": "application/json",
        },
        body: JSON.stringify({ updateId: ++update, ...body }),
      },
    );
    assert.equal((await response.json()).handled, true);
  }
  async function membership(chat, person, before, after, invite) {
    const member = (status) => ({ user: { id: person }, status });
    await event({
      membership: {
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(chat) },
        old_chat_member: member(before),
        new_chat_member: member(after),
        ...(invite ? { invite_link: { invite_link: invite } } : {}),
      },
    });
  }
  return {
    removals,
    members,
    async admit(cookie, target, person) {
      const path = "community/target-" + target.id;
      const { url } = await (
        await operation(path + "/" + target.id, {}, cookie)
      ).json();
      assert.ok(url);
      await event({
        event: {
          chat: { id: Number(target.chat) },
          from: { id: person, is_bot: false },
          invite_link: { invite_link: url },
        },
      });
      await processCommunityRequest();
      assert.ok(members.has(target.chat + "/" + person));
      await membership(target.chat, person, "left", "member", url);
    },
    async leave(target, person) {
      members.delete(target.chat + "/" + person);
      await membership(target.chat, person, "member", "left");
    },
    async review(count) {
      for (let i = 0; i < count; i++)
        assert.equal(await processManagedMembership(), true);
    },
  };
}
