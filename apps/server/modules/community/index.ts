import { reconcilePreviousTelegram } from "../identity/index.js";
import { lockedCommunityExpiry } from "../access/index.js";
import { z } from "zod";
import {
  approvalTimeoutMs,
  communityCommand,
  communityResult,
  communitySettings,
  joinRequest,
} from "../../../../packages/contracts/community.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { communityRights, purchasedCommunities } from "../access/index.js";
import {
  confirmedTelegramAccount,
  confirmedTelegram,
  resolveAccount,
} from "../identity/index.js";
import {
  observeMembership,
  awaitMembership,
  dispatchApproval,
  transferAdmission,
  clearDispatch,
  managedAdmissions,
  releaseAdmission,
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
    signal: AbortSignal.timeout(
      command.action === "approve" ? approvalTimeoutMs + 2000 : 12000,
    ),
  });
  if (!response.ok) throw new Error("Community provider unavailable");
  return communityResult.parse(await response.json());
}
function checkMembership(
  account: string,
  target: string,
  command: z.infer<typeof communityCommand>,
) {
  return observeMembership(account, target, bot(), command.person, () =>
    telegram(command),
  );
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
  if (request.approved) {
    // Approval already bound this account and recipient. Expiry or a subsequent refund
    // cannot undo an admission Telegram actually processed.
    const { state } = await checkMembership(
      request.account_id,
      request.target,
      {
        action: "observe",
        chat: request.chat,
        person: request.person,
      },
    );
    if (state === "unavailable" || (state === "outside" && request.active))
      return;
    await finishRequest(bot(), request.update_id);
    return;
  }
  const result = await observeMembership(
    request.account_id,
    request.target,
    bot(),
    request.person,
    async (query) => {
      const recipient = { chat: request.chat, person: request.person };
      if (
        request.person === request.recipient &&
        settings().targets.some(
          (t) => t.chat === request.chat && t.id === request.target,
        )
      ) {
        const observed = await telegram({ action: "observe", ...recipient });
        const linked = await confirmedTelegramAccount(
          query,
          bot(),
          request.person,
        );
        const expiry =
          linked === request.account_id
            ? await lockedCommunityExpiry(query, linked, request.target)
            : undefined;
        const expires = Math.min(
          request.expires,
          expiry ?? 0,
          Date.now() / 1000 + 5,
        );
        if (expires > Date.now() / 1000) {
          if (observed.state !== "outside" && observed.state !== "member")
            return observed;
          await dispatchApproval(
            bot(),
            request.update_id,
            linked!,
            request.target,
          );
          if (observed.state === "member") return observed;
          const result = await telegram({
            action: "approve",
            ...recipient,
            expires,
          });
          if (result.state === "requested")
            await awaitMembership(query, bot(), request.update_id);
          if (result.state === "outside" && !request.unsettled)
            await clearDispatch(query, bot(), request.update_id);
          return result;
        }
      }
      const decline = await telegram({ action: "decline", ...recipient });
      // Declining a request does not observe the person's membership.
      return {
        state: decline.state === "outside" ? "declined" : decline.state,
      };
    },
  );
  if (result.state === "requested") return;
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
    /^\/api\/v1\/community\/(club|(?:target-)?[a-f0-9-]{36})(?:\/([a-f0-9-]{36}))?$/.exec(
      path,
    ) ?? [];
  const targetId = scope?.startsWith("target-") ? scope.slice(7) : undefined;
  if (
    !scope ||
    (scope !== "club" && !z.uuid().safeParse(targetId ?? scope).success) ||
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
    scope === "club" || targetId
      ? new Set<string>()
      : await purchasedCommunities(account.accountId, scope);
  const targets = config.targets.filter(
    (t) =>
      (targetId
        ? t.id === targetId
        : t.scope === scope || (t.scope === "course" && bundled.has(t.id))) &&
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
    const result = await checkMembership(account.accountId, id, {
      action: "invite",
      chat,
      person,
      expires,
    });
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
        const { state } = await checkMembership(account.accountId, t.id, {
          action: "observe",
          chat: t.chat,
          person,
        });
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

export function processLostMemberships() {
  const botId = bot();
  return reconcilePreviousTelegram(botId, async (account, person) => {
    const managed = await managedAdmissions(account, botId, person);
    const configured = settings().targets;
    let complete = true;
    for (const { target, chat } of managed) {
      try {
        const result = await observeMembership(
          account,
          target,
          botId,
          person,
          async (query) => {
            const currentAdmissions = await managedAdmissions(
              account,
              botId,
              person,
              query,
            );
            const basis = currentAdmissions.find(
              (row) => row.target === target && row.chat === chat,
            );
            if (!basis) return { state: "retained" };
            const linked = await confirmedTelegramAccount(query, botId, person);
            if (linked) {
              for (const current of configured.filter((t) => t.chat === chat)) {
                if (
                  (await lockedCommunityExpiry(query, linked, current.id)) !==
                  undefined
                ) {
                  if (linked !== account || target !== current.id)
                    await transferAdmission(
                      query,
                      account,
                      target,
                      botId,
                      person,
                      linked,
                      current.id,
                    );
                  return { state: "retained" };
                }
              }
            }
            const result = await telegram({ action: "remove", chat, person });
            if (result.state === "outside" || result.state === "restricted") {
              if (basis.unsettled && !result.removed) {
                // A timed-out approval can still take effect. Only an observed removal
                // or a confirmed cancellation closes a dispatch with unknown outcome.
                if (
                  !basis.can_cancel ||
                  !(await telegram({ action: "decline", chat, person }))
                    .cancelled
                )
                  return { state: "unavailable" };
              }
              await releaseAdmission(query, account, target, botId, person);
            }
            return result;
          },
        );
        if (!["retained", "outside", "restricted"].includes(result.state))
          complete = false;
      } catch {
        complete = false;
      }
    }
    return complete;
  });
}
