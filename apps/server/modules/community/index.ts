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
  observeMembership,
  beginObservation,
  awaitMembership,
  saveInvitation,
  queueRequest,
  nextRequest,
  finishRequest,
  pending,
} from "./adapters/database.js";
const settings = () =>
  communitySettings.parse(JSON.parse(process.env.COMMUNITY_SETTINGS ?? "{}"));
export function clubCommunityIds() {
  return new Set(
    settings()
      .targets.filter((t) => t.scope === "club")
      .map((t) => t.id),
  );
}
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
  const { updateId, event } = z
    .object({ updateId: z.number().int().nonnegative(), event: joinRequest })
    .parse(await readJson(request));
  const url = event.invite_link?.invite_link;
  const handled =
    url &&
    (await queueRequest(
      bot(),
      updateId,
      String(event.chat.id),
      String(event.from.id),
      url,
    ));
  return Response.json({ handled: !!handled });
}

export async function processCommunityRequest() {
  const request = await nextRequest(bot());
  if (!request) return;
  const observationId = await beginObservation();
  if (request.approved) {
    // Approval already bound this account and recipient. Expiry or a subsequent refund
    // cannot undo an admission Telegram actually processed.
    const { state } = await telegram({
      action: "observe",
      chat: request.chat,
      person: request.person,
    });
    if (state === "unavailable" || (state === "outside" && request.active))
      return;
    if (state === "member")
      await observeMembership(
        request.account_id,
        request.target,
        bot(),
        request.person,
        true,
        observationId,
      );
    await finishRequest(bot(), request.update_id);
    return;
  }
  const rights = await communityRights(request.account_id);
  const allowed =
    request.active &&
    request.person === request.recipient &&
    (await confirmedTelegram(request.account_id)) === request.person &&
    settings().targets.some(
      (t) =>
        t.chat === request.chat && t.id === request.target && rights.has(t.id),
    );
  const result = await telegram(
    allowed
      ? {
          action: "approve",
          chat: request.chat,
          person: request.person,
          expires: Math.min(
            request.expires,
            rights.get(request.target) ?? Infinity,
          ),
        }
      : { action: "decline", chat: request.chat, person: request.person },
  );
  if (allowed && result.state === "requested") {
    await awaitMembership(bot(), request.update_id);
    return;
  }
  if (allowed && result.state === "member")
    await observeMembership(
      request.account_id,
      request.target,
      bot(),
      request.person,
      true,
      observationId,
    );
  if (result.state !== "unavailable")
    await finishRequest(bot(), request.update_id);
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
  if (
    !scope ||
    (scope !== "club" && !z.uuid().safeParse(scope).success) ||
    (id && !z.uuid().safeParse(id).success)
  )
    return fail(404);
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
    const observationId = await beginObservation();
    const result = await telegram({ action: "invite", chat, person, expires });
    if (
      result.state === "member" ||
      result.state === "outside" ||
      result.state === "restricted"
    )
      await observeMembership(
        account.accountId,
        id,
        bot(),
        person,
        result.state === "member",
        observationId,
      );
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
        const observationId = await beginObservation();
        const { state } = await telegram({
          action: "observe",
          chat: t.chat,
          person,
        });
        if (state === "member" || state === "outside" || state === "restricted")
          await observeMembership(
            account.accountId,
            t.id,
            bot(),
            person,
            state === "member",
            observationId,
          );
        if (state === "member") {
          return {
            ...row,
            state,
            ...(t.chat.startsWith("-100")
              ? { url: "https://t.me/c/" + t.chat.slice(4) + "/1" }
              : {}),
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
