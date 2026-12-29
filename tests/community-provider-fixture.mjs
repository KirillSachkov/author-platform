// Run only inside the isolated controlled bot, alongside its regular update entry point.
import { serveTelegramOperations } from "../apps/telegram/operations.js";
import { existsSync, writeFileSync, renameSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
if (process.env.TELEGRAM_CONFIG_FILE || process.env.TELEGRAM_BOT_ID)
  throw new Error("Controlled bot required");
const file = "/tmp/community-provider.json";
let state = { members: {}, events: [] };
function publish() {
  const temporary = file + "." + randomUUID();
  writeFileSync(temporary, JSON.stringify(state));
  renameSync(temporary, file);
}
// Provider actions, deferred approvals and fixture controls share this event
// loop. Every update reads the latest state and publishes it before yielding.
createServer(async (req, res) => {
  if (req.method === "GET") {
    res.end("ready");
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const command = JSON.parse(Buffer.concat(chunks).toString());
  if (command.reset) state = command.reset;
  else {
    Object.assign(state, command.settings);
    Object.assign(state.members, command.members);
    if (command.clearEvents)
      state.events = state.events.filter((e) => e[0] !== command.clearEvents);
  }
  publish();
  res.end("OK");
}).listen(9867, "127.0.0.1");
serveTelegramOperations(
  async (method, body) => {
    const { chat_id: chat, user_id: person } = body;
    if (state.offline || state.offlineChats?.includes(chat))
      throw new Error("Unavailable");
    if (method === "getChatMember") {
      if (
        state.trackOutside &&
        person !== "100" &&
        chat === state.deferredApproval &&
        !state.members[chat + ":" + person]
      ) {
        state.events.push(["outside", chat, person]);
        publish();
      }
      if (person === "100")
        return { status: "administrator", can_invite_users: !state.noAdmin };
      const status = state.members[chat + ":" + person] ?? "left";
      const hold = "/tmp/community-observe-hold-" + person;
      if (existsSync(hold)) {
        writeFileSync(hold + ".started", "started");
        while (existsSync(hold)) await delay(30);
      }
      const memberHold = "/tmp/community-member-hold-" + person;
      if (status === "member" && existsSync(memberHold)) {
        writeFileSync(memberHold + ".started", "started");
        while (existsSync(memberHold)) await delay(30);
      }
      return { status, user: { id: Number(person), first_name: "Мария" } };
    }
    if (method === "sendMessage") {
      if (state.refuseGroup) return false;
      state.greetings = [...(state.greetings ?? []), body];
      publish();
      return { message_id: state.greetings.length };
    }
    if (
      method === "declineChatJoinRequest" &&
      state.pendingManual?.[chat] === person
    )
      delete state.pendingManual[chat];
    if (method === "createChatInviteLink") {
      if (body.creates_join_request !== true)
        throw new Error("Join request required");
      return { invite_link: "https://t.me/+" + randomUUID() };
    }
    if (
      method === "approveChatJoinRequest" &&
      state.manualApprovalRace === chat
    ) {
      state.members[chat + ":" + person] = "member";
      state.events.push(["missing", chat, person]);
      publish();
      return false;
    }
    if (method === "approveChatJoinRequest" && state.failApproval) {
      state.events.push(["unavailable", chat, person]);
      publish();
      throw new Error("Approval unavailable");
    }
    if (
      method === "approveChatJoinRequest" &&
      state.deferredApproval === chat
    ) {
      state.events.push(["dispatch", chat, person]);
      publish();
      const origin = state;
      const pending = setInterval(() => {
        if (state !== origin) {
          clearInterval(pending);
          return;
        }
        if (!state.applyDeferred) return;
        clearInterval(pending);
        state.members[chat + ":" + person] = "member";
        state.events.push(["lateMember", chat, person]);
        publish();
      }, 100);
      throw new Error("Unknown approval outcome");
    }
    if (method === "unbanChatMember" && state.failRemoval) {
      const hold = "/tmp/community-refusal-hold-" + person;
      if (existsSync(hold)) {
        writeFileSync(hold + ".started", "started");
        while (existsSync(hold)) await delay(20);
      }
      state.events.push(["removalUnavailable", chat, person]);
      publish();
      throw new Error("Removal unavailable");
    }
    if (method === "approveChatJoinRequest")
      state.members[chat + ":" + person] = "member";
    else if (method === "unbanChatMember")
      state.members[chat + ":" + person] = "left";
    else if (method !== "declineChatJoinRequest")
      throw new Error("Unexpected method");
    state.events.push([method, chat, person]);
    publish();
    if (method === "approveChatJoinRequest" && state.loseApprovalReply === chat)
      throw new Error("Lost approval acknowledgement");
    return true;
  },
  "100",
  new Set(["-1003800", "-1003801", "-1003802"]),
  async ({ id, chat, text, buttons }) => {
    const hold = "/tmp/funnel-relay-hold-" + id;
    writeFileSync("/tmp/funnel-relay-started-" + id, "started");
    while (existsSync(hold)) await delay(50);
    const outcome = state.relay ?? "delivered";
    state.messages = [
      ...(state.messages ?? []),
      { chat, text, buttons, outcome },
    ];
    publish();
    return outcome;
  },
);
