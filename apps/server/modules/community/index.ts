import { reconcilePreviousTelegram } from "../identity/index.js";
import {
  clubRights,
  lessonAccess,
  lockedCommunityExpiry,
} from "../access/index.js";
import { z } from "zod";
import {
  approvalTimeoutMs,
  communityCommand,
  communityResult,
  communitySettings,
  joinRequest,
  membershipUpdate,
} from "../../../../packages/contracts/community.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import { communityRights, purchasedCommunities } from "../access/index.js";
import {
  confirmedTelegramAccount,
  confirmedTelegram,
  resolveAccount,
} from "../identity/index.js";
import {
  type Admission,
  observeMembership,
  awaitMembership,
  dispatchApproval,
  transferAdmission,
  hasManagedAdmission,
  managedAdmissions,
  nextManagedAdmission,
  releaseAdmission,
  saveInvitation,
  acceptRequest,
  ingestAdmission,
  applyMembershipSource,
  requestOpen,
  nextRequest,
  finishRequest,
  pending,
} from "./adapters/database.js";
const settings = () =>
  communitySettings.parse(JSON.parse(process.env.COMMUNITY_SETTINGS ?? "{}"));
export function configuredCommunityIds() {
  return settings().targets.map((t) => t.id);
}

export function clubCommunityParts() {
  return settings()
    .targets.filter((t) => t.scope === "club")
    .map(({ id, title }) => ({
      kind: "community" as const,
      id,
      title,
      days: null,
    }));
}
export function clubCommunityIds() {
  return new Set(clubCommunityParts().map((t) => t.id));
}
const bot = () => process.env.TELEGRAM_BOT_ID ?? "controlled";
const fail = (status: number) =>
  Response.json({ error: "request_rejected" }, { status });
// The bot answered, but Telegram did not give the result.
class CommunityRefusal extends Error {}
async function telegram(command: z.infer<typeof communityCommand>) {
  let origin = "http://telegram:8081";
  if (
    process.env.SCENARIO_CHILD === "1" &&
    process.env.SCENARIO_SITUATION === "migration"
  ) {
    const port = process.env.SCENARIO_COMMUNITY_PORT;
    if (!port) return communityResult.parse({ state: "unavailable" });
    origin =
      "http://127.0.0.1:" +
      z.coerce.number().int().min(1).max(65535).parse(port);
  }
  const response = await fetch(origin + "/community", {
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
  if (!response.ok)
    throw new CommunityRefusal("Community provider unavailable");
  return communityResult.parse(await response.json());
}
function checkMembership(
  account: string,
  target: string,
  command: z.infer<typeof communityCommand>,
) {
  return observeMembership(
    { account, target, bot: bot(), person: command.person, chat: command.chat },
    () => telegram(command),
  );
}
async function receive(request: Request) {
  const secret = process.env.TELEGRAM_INTERNAL_SECRET;
  if (!secret || request.headers.get("authorization") !== "Bearer " + secret)
    return fail(403);
  const body = z
    .union([
      z.object({ updateId: z.int().nonnegative(), event: joinRequest }),
      z.object({
        updateId: z.int().nonnegative(),
        membership: membershipUpdate,
      }),
    ])
    .parse(await readJson(request));
  const event = "event" in body ? body.event : body.membership;
  const chat = String(event.chat.id);
  const targets = settings().targets.filter((t) => t.chat === chat);
  const botId = bot();
  const person = String(
    "from" in event ? event.from.id : event.new_chat_member.user.id,
  );
  if (
    !targets.length &&
    ("from" in event || !(await hasManagedAdmission(botId, chat, person)))
  )
    return Response.json({ handled: false });
  const handled = await ingestAdmission(
    botId,
    chat,
    person,
    body.updateId,
    event.date,
    async (query) => {
      if ("from" in event)
        return acceptRequest(
          query,
          botId,
          chat,
          person,
          body.updateId,
          event.invite_link?.invite_link,
          async (account, target) =>
            targets.some((t) => t.id === target) &&
            (await confirmedTelegramAccount(query, botId, person)) ===
              account &&
            (await lockedCommunityExpiry(query, account, target)) !== undefined,
        );
      const member = (m: typeof event.new_chat_member) =>
        ["creator", "administrator", "member"].includes(m.status) ||
        (m.status === "restricted" && !!m.is_member);
      if (member(event.old_chat_member) === member(event.new_chat_member))
        return false;
      return applyMembershipSource(
        query,
        botId,
        chat,
        person,
        member(event.new_chat_member),
        event.invite_link?.invite_link,
        !!event.via_join_request || !!event.via_chat_folder_invite_link,
      );
    },
  );
  return Response.json({ handled });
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
    {
      account: request.account_id,
      target: request.target,
      bot: bot(),
      person: request.person,
      chat: request.chat,
    },
    async (query) => {
      if (!(await requestOpen(query, bot(), request.update_id)))
        return { state: "superseded" };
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
        if (request.managed && linked !== request.account_id)
          return { state: "unresolved" };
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
          if (observed.state !== "outside") return observed;
          await dispatchApproval(
            bot(),
            request.update_id,
            linked!,
            request.target,
          );

          const result = await telegram({
            action: "approve",
            ...recipient,
            expires,
          });
          if (result.state === "requested")
            await awaitMembership(query, bot(), request.update_id);
          // A missing request may have been approved manually. Await the actual join source.
          return result.state === "outside" ? { state: "unresolved" } : result;
        }
      }
      // Telegram moderates by chat and person. A queued invalid request may already
      // have been replaced at Telegram, even before the replacement reaches our API.
      return { state: "not_admitted" };
    },
  );
  if (result.state === "requested") return;
  if (result.state !== "unavailable")
    await finishRequest(bot(), request.update_id);
}
export async function handleCommunity(request: Request) {
  const path = new URL(request.url).pathname;
  if (path === "/internal/community/managed" && request.method === "POST") {
    const secret = process.env.TELEGRAM_INTERNAL_SECRET;
    if (!secret || request.headers.get("authorization") !== "Bearer " + secret)
      return fail(403);
    const command = communityCommand.safeParse(await readJson(request));
    if (
      !command.success ||
      command.data.action !== "remove" ||
      !(await hasManagedAdmission(
        bot(),
        command.data.chat,
        command.data.person,
      ))
    )
      return fail(403);
    return new Response(null, { status: 204 });
  }
  if (path === "/internal/community/join" && request.method === "POST")
    return receive(request);
  const account = await resolveAccount(request.headers);
  if (!account) return fail(401);
  const [, scope, id] =
    /^\/api\/v1\/community\/(mine|club|(?:target-)?[a-f0-9-]{36})(?:\/([a-f0-9-]{36}))?$/.exec(
      path,
    ) ?? [];
  const targetId = scope?.startsWith("target-") ? scope.slice(7) : undefined;
  if (
    !scope ||
    (scope !== "mine" &&
      scope !== "club" &&
      !z.uuid().safeParse(targetId ?? scope).success) ||
    (id && !z.uuid().safeParse(id).success)
  )
    return fail(404);
  if ((scope === "mine" && id) || request.method !== (id ? "POST" : "GET"))
    return fail(405);
  if (
    id &&
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  )
    return fail(415);
  const config = settings();
  const rights = await communityRights(account.accountId);
  const bundled =
    scope === "mine" || scope === "club" || targetId
      ? new Set<string>()
      : await purchasedCommunities(account.accountId, scope);
  const entitled = config.targets.filter(
    (t) =>
      (targetId
        ? t.id === targetId
        : scope === "mine" ||
          t.scope === scope ||
          (t.scope === "course" && bundled.has(t.id))) && rights.has(t.id),
  );
  // Different purchases may grant different targets for the same Telegram chat.
  const targets =
    scope === "mine"
      ? [...new Map(entitled.map((t) => [t.chat, t])).values()]
      : entitled;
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
  let introduction =
    scope === "mine" ? null : (config.introductions[scope] ?? null);
  if (introduction && account.role !== "author") {
    const allowed = targetId
      ? rights.has(targetId)
      : scope === "club"
        ? !!(await clubRights(account.accountId)).active
        : (await lessonAccess(account)).allowsCourse(scope);
    if (!allowed) introduction = null;
  }
  return Response.json({
    introduction,
    linked: !!person,
    rows,
  });
}

const welcomeInviteSeconds = 7 * 24 * 3600;
// Personal invitations for a message from the bot. They live longer than the ones
// opened on the site: approval checks the person and the current right again.
// Nothing is created until every chat has answered or the wait is over, and an
// unreachable bot is always waited for: it could not send the message either.
export async function clubInvitations(
  account: string,
  waitIsOver: () => Promise<boolean>,
) {
  const person = await confirmedTelegram(account);
  if (!person) return null;
  const { targets, introductions } = settings();
  const rights = await communityRights(account);
  const own = targets.filter((t) => t.scope === "club" && rights.has(t.id));
  let reachable = !own.length;
  const observed = [];
  for (const target of own) {
    const { id, chat } = target;
    let state: z.infer<typeof communityResult>["state"] = "unavailable";
    try {
      ({ state } = await checkMembership(account, id, {
        action: "observe",
        chat,
        person,
      }));
      reachable = true;
    } catch (error) {
      if (error instanceof CommunityRefusal) reachable = true;
    }
    observed.push({ ...target, state });
  }
  let complete = observed.every((t) => t.state !== "unavailable");
  if (!complete && (!(await waitIsOver()) || !reachable)) return null;
  const chats = [];
  for (const { id, chat, title, kind, state } of observed) {
    if (state !== "outside") {
      chats.push({ title, kind });
      continue;
    }
    const expires = Math.floor(
      Math.min(
        Date.now() / 1000 + welcomeInviteSeconds,
        rights.get(id) ?? Infinity,
      ),
    );
    let invite: string | undefined;
    try {
      ({ invite } = await checkMembership(account, id, {
        action: "invite",
        chat,
        person,
        expires,
      }));
      if (invite)
        await saveInvitation(invite, bot(), chat, person, account, id, expires);
    } catch {
      if (!(await waitIsOver())) return null;
      invite = undefined;
      complete = false;
    }
    chats.push({ title, kind, invite });
  }
  return { person, chats, complete, introduction: introductions.club };
}

async function reconcileAdmission(
  admission: Admission,
  configured: ReturnType<typeof settings>["targets"],
  confirmedUpdate?: string,
) {
  const { account, target, bot: botId, person, chat } = admission;
  return observeMembership(admission, async (query) => {
    const currentAdmissions = await managedAdmissions(
      account,
      botId,
      person,
      query,
      confirmedUpdate,
    );
    const basis = currentAdmissions.find(
      (row) => row.target === target && row.chat === chat,
    );
    if (!basis) return { state: "retained" };
    const linked = await confirmedTelegramAccount(query, botId, person);
    if (linked) {
      for (const current of configured.filter((t) => t.chat === chat)) {
        if (
          (await lockedCommunityExpiry(query, linked, current.id)) !== undefined
        ) {
          if (linked !== account || target !== current.id)
            await transferAdmission(query, admission, linked, current.id);
          return { state: "retained" };
        }
      }
    }
    if (!basis.confirmed) {
      // A status read alone cannot identify which invitation admitted the person.
      await telegram({ action: "observe", chat, person });
      return { state: "unresolved" };
    }
    const result = await telegram({ action: "remove", chat, person });
    if (result.state === "outside" || result.state === "restricted") {
      if (basis.unsettled && !result.removed) return { state: "unresolved" };
      await releaseAdmission(query, admission);
    }
    return result;
  });
}

export async function processManagedMembership() {
  const configured = settings().targets;
  const botId = bot();
  const admission = await nextManagedAdmission(botId);
  if (!admission) return false;
  await reconcileAdmission(
    { ...admission, bot: botId },
    configured,
    admission.update_id,
  );
  return true;
}

export function processLostMemberships() {
  const botId = bot();
  return reconcilePreviousTelegram(botId, async (account, person) => {
    const managed = await managedAdmissions(account, botId, person);
    const configured = settings().targets;
    let complete = true;
    for (const { target, chat } of managed) {
      try {
        const result = await reconcileAdmission(
          { account, target, bot: botId, person, chat },
          configured,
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

export async function supportGroups(
  account: string,
  person: string | null,
  targetId?: string,
) {
  const rights = await communityRights(account);
  const config = settings().targets;
  const ids = Array.from(rights.keys()).filter(
    (id) => targetId === undefined || id === targetId,
  );
  return Promise.all(
    ids.map(async (id) => {
      const target = config.find((t) => t.id === id);
      let state = "preparing";
      if (!target) state = "unavailable";
      else if (person) {
        try {
          const result = await checkMembership(account, id, {
            action: "observe",
            chat: target.chat,
            person,
          });
          state =
            result.state === "outside" &&
            (await pending(bot(), target.chat, person, account))
              ? "requested"
              : result.state;
        } catch {
          state = "unavailable";
        }
      }
      return { id, title: target?.title ?? id, state };
    }),
  );
}

export function transferCommunities() {
  return settings().targets.map(({ id, chat, scope }) => ({
    target: id,
    chat,
    club: scope === "club",
  }));
}
