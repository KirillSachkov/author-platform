import { z } from "zod";
import {
  communityCommand,
  communityResult,
  communitySettings,
  joinRequest,
} from "../../../../packages/contracts/community.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { communityRights, purchasedCommunities } from "../access/index.js";
import { confirmedTelegram, resolveAccount } from "../identity/index.js";
import {
  saveInvitation,
  lookupInvitation,
  markRequested,
  pending,
  clearRequests,
} from "./adapters/database.js";
const settings = () =>
  communitySettings.parse(JSON.parse(process.env.COMMUNITY_SETTINGS ?? "{}"));
const bot = () => process.env.TELEGRAM_BOT_ID ?? "controlled";
const fail = (status: number) =>
  Response.json({ error: "request_rejected" }, { status });
async function telegram(command: z.infer<typeof communityCommand>) {
  const response = await fetch("http://telegram:8081/community", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.TELEGRAM_INTERNAL_SECRET,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Community provider unavailable");
  return communityResult.parse(await response.json());
}
async function receive(request: Request) {
  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret)
    return fail(403);
  const event = joinRequest.parse(await readJson(request));
  const url = event.invite_link?.invite_link;
  const chat = String(event.chat.id),
    person = String(event.from.id);
  const invite = url && (await lookupInvitation(bot(), chat, url));
  if (!invite || !url) return Response.json({ handled: false });
  const rights = await communityRights(invite.account_id);
  const targets = settings().targets;
  const allowed =
    invite.active &&
    invite.person === person &&
    (await confirmedTelegram(invite.account_id)) === person &&
    targets.some((t) => t.chat === chat && rights.has(t.id));
  if (allowed) await markRequested(url);
  const result = await telegram({
    action: allowed ? "approve" : "decline",
    chat,
    person,
  });
  if (result.state === "unavailable") return fail(503);
  return Response.json({ handled: true });
}
export async function handleCommunity(request: Request) {
  const path = new URL(request.url).pathname;
  if (path === "/internal/community/join" && request.method === "POST")
    return receive(request);
  const account = await resolveAccount(request.headers);
  if (!account) return fail(401);
  const [, scope, id] =
    /^\/api\/v1\/community\/(club|[a-f0-9-]{36})(?:\/([a-f0-9-]{36}))?$/.exec(
      path,
    ) ?? [];
  if (!scope) return fail(404);
  if (request.method !== (id ? "POST" : "GET")) return fail(405);
  if (
    id &&
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return fail(415);
  const config = settings();
  const rights = await communityRights(account.accountId);
  const bundled =
    scope === "club"
      ? new Set<string>()
      : await purchasedCommunities(account.accountId, scope);
  const targets = config.targets.filter(
    (t) =>
      (t.scope === scope || (t.scope === "course" && bundled.has(t.id))) &&
      rights.has(t.id),
  );
  const person = await confirmedTelegram(account.accountId);
  if (id) {
    const target = targets.find((t) => t.id === id);
    if (!target || !person) return fail(403);
    const chat = target.chat;
    const expires = Math.min(
      Math.floor(Date.now() / 1000) + 600,
      rights.get(id) ?? Infinity,
    );
    if (expires <= Date.now() / 1000) return fail(403);
    const result = await telegram({ action: "invite", chat, person, expires });
    if (!result.invite) return Response.json({ state: result.state });
    await saveInvitation(
      result.invite,
      bot(),
      chat,
      person,
      account.accountId,
      id,
      expires,
    );
    return Response.json({ state: "outside", url: result.invite });
  }
  const rows = await Promise.all(
    targets.map(async (t) => {
      const row = { id: t.id, title: t.title, kind: t.kind };
      if (!person) return { ...row, state: "preparing" };
      try {
        const { state } = await telegram({
          action: "observe",
          chat: t.chat,
          person,
        });
        if (state === "member") {
          await clearRequests(bot(), t.chat, person, account.accountId);
          return {
            ...row,
            state,
            url: "https://t.me/c/" + t.chat.replace(/^-100/, "") + "/1",
          };
        }
        const waiting =
          state === "outside" &&
          (await pending(bot(), t.chat, person, account.accountId));
        return { ...row, state: waiting ? "requested" : state };
      } catch {
        return { ...row, state: "unavailable" };
      }
    }),
  );
  return Response.json({
    introduction: config.introductions[scope] ?? null,
    linked: !!person,
    rows,
  });
}
