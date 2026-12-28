import { readOnce } from "../../../../packages/runtime/request-reads.js";
import { deviceName } from "./device.js";
import type { PrepareAccountMerge } from "../../../../packages/runtime/account-merge.js";
import {
  contactRequest,
  deliverContactNotification as sendPendingNotice,
} from "./adapters/contact.js";
export function deliverContactNotification() {
  return sendPendingNotice();
}
import {
  beginRecovery as startRecovery,
  confirmRecovery,
} from "./adapters/recovery.js";
export function beginRecovery(
  authorAccountId: string,
  accountId: string,
  input: unknown,
) {
  return startRecovery(authorAccountId, accountId, input);
}
import {
  beginTelegram,
  acknowledgeTelegram,
  browserTelegram,
  linkedTelegram,
  receiveTelegram,
  type CloseAgents,
} from "./adapters/telegram.js";
import {
  telegramEvent,
  telegramId as telegramPerson,
  telegramAcknowledgement,
  telegramProof,
  telegramBegin,
} from "../../../../packages/contracts/telegram.js";
import { readJson } from "../../../../packages/runtime/read-json.js";

import {
  normalizedEmail,
  requestCode,
  signIn,
  signOut,
  type AccountView,
} from "../../../../packages/contracts/identity.js";

import {
  auth,
  issueAndDeliverCode,
  issueVerifiedSession,
  signInWithEmail,
} from "./adapters/better-auth.js";
import {
  configureAuthor as changeGrant,
  isAuthor as hasGrant,
  withDeliveryReservation,
} from "./adapters/database.js";
export function isAuthor(accountId: string, query?: TransactionQuery) {
  return hasGrant(accountId, query);
}
export function configureAuthor(action: "grant" | "revoke", email: string) {
  return changeGrant(action, normalizedEmail.parse(email));
}
export async function resolveAccount(
  headers: Headers,
): Promise<AccountView | null> {
  return (await currentSession(headers))?.account ?? null;
}
type CurrentSession = { account: AccountView; sessionId: string } | null;
async function currentSession(headers: Headers): Promise<CurrentSession> {
  const cookie = headers.get("cookie");
  if (!cookie) return null;
  return readOnce(["session", cookie], () => readSession(headers));
}
async function readSession(headers: Headers): Promise<CurrentSession> {
  const session = await auth().api.getSession({ headers });
  if (!session) return null;
  const { id: accountId, email } = session.user;
  if (
    !session.user.emailVerified &&
    (email !== null || !(await linkedTelegram(accountId)))
  )
    return null;
  return {
    sessionId: session.session.id,
    account: {
      accountId,
      email,
      role:
        session.user.emailVerified && (await isAuthor(accountId))
          ? "author"
          : "buyer",
    },
  };
}
export async function requireAuthor(headers: Headers) {
  const account = await resolveAccount(headers);
  if (!account) return { ok: false as const, status: 401 as const };
  if (account.role !== "author")
    return { ok: false as const, status: 403 as const };
  return { ok: true as const, account };
}

function error(status: number, error: string) {
  return Response.json({ error }, { status });
}
export async function handleIdentity(
  request: Request,
  prepare?: PrepareAccountMerge,
  hasClub?: (account: string) => Promise<boolean>,
  closeAgents?: CloseAgents,
  roster?: {
    claim: (telegramId: string) => Promise<RosterPlace>;
    release: ReleasePlace;
  },
): Promise<Response> {
  // The greeting and the sign-in work even when the club place cannot be checked.
  const claimPlace = async (telegramId: string) => {
    try {
      return (await roster?.claim(telegramId)) ?? null;
    } catch {
      console.error("Roster place delayed");
      return null;
    }
  };
  const path = new URL(request.url).pathname;
  if (
    request.method === "POST" &&
    path.startsWith("/api/v1/account/contact/")
  ) {
    const session = await currentSession(request.headers);
    if (!session || request.headers.has("authorization"))
      return error(401, "sign_in_required");
    if (
      request.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return error(415, "json_required");
    return contactRequest(
      {
        accountId: session.account.accountId,
        sessionId: session.sessionId,
        prepare,
      },
      path.slice("/api/v1/account/contact/".length),
      await readJson(request),
    );
  }
  if (request.method === "GET" && path === "/api/v1/author") {
    const decision = await requireAuthor(request.headers);
    return decision.ok
      ? Response.json(decision.account)
      : error(
          decision.status,
          decision.status === 401 ? "sign_in_required" : "author_required",
        );
  }
  if (request.method === "GET" && path === "/api/v1/auth/telegram/link") {
    const account = await resolveAccount(request.headers);
    return account
      ? Response.json({
          telegramId: (await linkedTelegram(account.accountId)) ?? null,
        })
      : error(401, "sign_in_required");
  }
  if (request.method === "GET" && path === "/api/v1/account") {
    const account = await resolveAccount(request.headers);
    return account ? Response.json(account) : error(401, "sign_in_required");
  }
  if (request.method !== "POST" || !path.startsWith("/api/v1/auth/"))
    return error(404, "not_found");
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json")
    return error(415, "json_required");
  const body = await readJson(request);
  if (path === "/api/v1/auth/recovery/confirm") return confirmRecovery(body);
  if (
    path === "/api/v1/auth/internal/telegram" ||
    path === "/api/v1/auth/internal/telegram/access" ||
    path === "/api/v1/auth/internal/telegram/ack"
  ) {
    const key = process.env.TELEGRAM_INTERNAL_SECRET;
    if (!key || request.headers.get("authorization") !== "Bearer " + key)
      return error(403, "forbidden");
    if (path.endsWith("/access")) {
      const sender = telegramPerson.safeParse(body);
      if (!sender.success) return error(400, "invalid_update");
      const place = await claimPlace(sender.data);
      const active = await identityTransaction(async (db) => {
        const account = await readLinkedAccount(
          (sql, args) => db.query(sql, args),
          transferBot().id,
          sender.data,
        );
        return account && hasClub ? await hasClub(account) : false;
      });
      return Response.json({ active: active === true, place });
    }
    if (path.endsWith("/ack")) {
      const ack = telegramAcknowledgement.safeParse(body);
      if (!ack.success) return error(400, "invalid_update");
      await acknowledgeTelegram(ack.data.updateId, ack.data.outcome);
      return Response.json({ ok: true });
    }
    const event = telegramEvent.safeParse(body);
    const place =
      event.success && event.data.action === "material"
        ? await claimPlace(event.data.telegramId)
        : null;
    return event.success
      ? Response.json(
          await receiveTelegram(
            event.data,
            {
              changes: request.headers.get("x-telegram-contact-change") === "1",
              device: request.headers.get("x-telegram-sign-in-device") === "1",
            },
            closeAgents,
            {
              greeting: place ? rosterWelcome : undefined,
              releasePlace: roster?.release,
            },
          ),
        )
      : error(400, "invalid_update");
  }
  if (path === "/api/v1/auth/telegram/begin") {
    const parsed = telegramBegin.safeParse(body);
    if (!parsed.success) return error(400, "invalid_request");
    const account = await resolveAccount(request.headers);
    const device = deviceName(request.headers.get("user-agent"));
    if (parsed.data.purpose === "login") {
      if (account) return error(409, "active_session");
      return Response.json(
        await beginTelegram("login", null, {
          email: parsed.data.email,
          device,
        }),
      );
    }
    if (!account) return error(401, "sign_in_required");
    if (!account.email) return error(409, "telegram_already_linked");
    return Response.json(
      await beginTelegram("link", account.accountId, { device }),
    );
  }
  const action = path.slice("/api/v1/auth/telegram/".length);
  if (
    path.startsWith("/api/v1/auth/telegram/") &&
    (action === "status" || action === "complete" || action === "cancel")
  ) {
    const proof = telegramProof.safeParse(body);
    if (!proof.success) return error(400, "invalid_request");
    const account = await resolveAccount(request.headers);
    let person: string | undefined;
    const response = await browserTelegram(
      action,
      proof.data.attemptId,
      proof.data.browserSecret,
      account?.accountId ?? null,
      issueVerifiedSession,
      (telegramId) => {
        person = telegramId;
      },
    );
    // Without a visit to /start the place opens with the first sign-in.
    if (person) await claimPlace(person);
    return response;
  }
  if (path === "/api/v1/auth/request-code") {
    const parsed = requestCode.safeParse(body);
    if (!parsed.success) return error(400, "invalid_address");
    const { email } = parsed.data;
    const result = await withDeliveryReservation("", email, () =>
      issueAndDeliverCode(email),
    );
    if (result === "limited") return error(429, "too_many_requests");
    if (result === "failed") return error(503, "mail_unavailable");
    return Response.json({ ok: true });
  }
  if (path === "/api/v1/auth/sign-in") {
    const parsed = signIn.safeParse(body);
    if (!parsed.success) return error(400, "invalid_code");
    if (await resolveAccount(request.headers))
      return error(409, "active_session");
    const response = await signInWithEmail(parsed.data.email, parsed.data.code);
    if (!response.ok)
      return response.status >= 500
        ? error(503, "unavailable")
        : error(400, "invalid_code");
    return cookieResponse(response);
  }
  if (path === "/api/v1/auth/sign-out") {
    if (!signOut.safeParse(body).success) return error(400, "invalid_request");
    return endSession(request.headers);
  }
  return error(404, "not_found");
}
async function endSession(headers: Headers) {
  const response = await auth().api.signOut({
    headers,
    asResponse: true,
  });
  if (!response.ok || (await resolveAccount(headers)))
    return error(503, "unavailable");
  return cookieResponse(response);
}

import {
  demoAccount,
  demoState,
  identityConnection,
} from "./adapters/database.js";
export function localStateAccount(...args: Parameters<typeof demoState>) {
  return demoState(...args);
}
export function localAccount(role: "author" | "buyer") {
  return demoAccount(role);
}
export async function switchLocalRole(headers: Headers, account?: string) {
  const ended = await endSession(headers);
  if (!account || !ended.ok) return ended;
  return identityConnection.transaction().execute(async (db) => {
    const response = await issueVerifiedSession(account, db);
    return response.ok ? cookieResponse(response) : error(503, "unavailable");
  });
}
function cookieResponse(response: Response) {
  const headers = new Headers();
  for (const cookie of response.headers.getSetCookie())
    headers.append("set-cookie", cookie);
  return Response.json({ ok: true }, { headers });
}

import { sessionActive as activeSession } from "./adapters/database.js";
import { identityTransaction, readLinkedAccount } from "./adapters/database.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
export function sessionActive(account: string, session: string) {
  return activeSession(account, session);
}
export async function playbackSessionId(headers: Headers) {
  return (await auth().api.getSession({ headers }))?.session.id;
}
import { sendContactMail } from "./adapters/mail.js";
export function sendTransactionalMail(
  email: string,
  subject: string,
  text: string,
) {
  return sendContactMail(email, subject, text);
}

export function confirmedTelegram(accountId: string) {
  return linkedTelegram(accountId);
}

export function confirmedTelegramAccount(
  query: TransactionQuery,
  bot: string,
  telegramId: string,
) {
  return readLinkedAccount(query, bot, telegramId);
}

import { reconcilePreviousTelegram as runReconciliation } from "./adapters/database.js";
export function reconcilePreviousTelegram(
  bot: string,
  reconcile: Parameters<typeof runReconciliation>[1],
) {
  return runReconciliation(bot, reconcile);
}

import { telegramRecipients } from "./adapters/database.js";
export function linkedRecipients(
  ...args: Parameters<typeof telegramRecipients>
) {
  return telegramRecipients(...args);
}

import {
  searchStudents as lookupStudents,
  supportContacts as readContacts,
  contactsOf as readManyContacts,
  withSupportContacts as withContacts,
  withOwnerRecipient as withOwner,
} from "./adapters/database.js";
export function supportContacts(account: string) {
  return readContacts(account);
}
export function contactsOf(...args: Parameters<typeof readManyContacts>) {
  return readManyContacts(...args);
}
export function withSupportContacts<T>(
  account: string,
  run: (contacts: Awaited<ReturnType<typeof readContacts>>) => Promise<T>,
) {
  return withContacts(account, run);
}
export function withOwnerRecipient(
  run: (recipient: string | undefined) => Promise<string>,
) {
  return withOwner(run);
}

export function searchStudents(query: string, cursor?: string) {
  return lookupStudents(query, cursor);
}

export async function sessionIdentity(headers: Headers) {
  return (await auth().api.getSession({ headers }))?.session.id;
}

import {
  grantRecipients as resolveRecipients,
  lockCurrentAccount as lockActiveId,
} from "./adapters/database.js";
export function lockCurrentAccount(query: TransactionQuery, account: string) {
  return lockActiveId(query, account);
}
export function grantRecipients(...args: Parameters<typeof resolveRecipients>) {
  return resolveRecipients(...args);
}

import { telegramSnapshot as readSnapshot } from "./adapters/database.js";
export function telegramSnapshot(
  query: TransactionQuery,
  bot: string,
  telegramId: string,
) {
  return readSnapshot(query, bot, telegramId);
}

import {
  historySubjects as previousSubjects,
  historyOwners as mergedOwners,
} from "./adapters/database.js";
export function historyOwners(query: TransactionQuery) {
  return mergedOwners(query);
}
export function historySubjects(account: string) {
  return previousSubjects(account);
}

import { withCurrentAccount as currentAccountWrite } from "./adapters/database.js";
export function withCurrentAccount(
  account: string,
  run: (query: TransactionQuery) => Promise<unknown>,
) {
  return currentAccountWrite(account, run);
}

import * as transferIdentity from "./adapters/transfer.js";
export function importedAccounts(
  ...args: Parameters<typeof transferIdentity.importedAccounts>
) {
  return transferIdentity.importedAccounts(...args);
}
export function inspectImportedBuyer(
  ...args: Parameters<typeof transferIdentity.inspectImportedBuyer>
) {
  return transferIdentity.inspectImportedBuyer(...args);
}
export function importBuyer(
  ...args: Parameters<typeof transferIdentity.importBuyer>
) {
  return transferIdentity.importBuyer(...args);
}
export function removeImportedBuyer(
  ...args: Parameters<typeof transferIdentity.removeImportedBuyer>
) {
  return transferIdentity.removeImportedBuyer(...args);
}
import * as telegramIdentity from "./adapters/telegram.js";
import type { ReleasePlace } from "./adapters/telegram.js";
export function ensureTelegramBuyer(
  ...args: Parameters<typeof telegramIdentity.ensureTelegramBuyer>
) {
  return telegramIdentity.ensureTelegramBuyer(...args);
}
export function lockTelegram(
  ...args: Parameters<typeof telegramIdentity.lockTelegram>
) {
  return telegramIdentity.lockTelegram(...args);
}
import {
  rosterWelcome,
  type RosterPlace,
} from "../../../../packages/contracts/transfer-roster.js";
export function transferBot(
  ...args: Parameters<typeof transferIdentity.transferBot>
) {
  return transferIdentity.transferBot(...args);
}

import { removeExpiredSessions as removeSessions } from "./adapters/database.js";
export function removeExpiredSessions() {
  return removeSessions();
}

import { duringSession } from "./adapters/database.js";
export async function whileSignedIn<T>(
  headers: Headers,
  work: (query: TransactionQuery) => Promise<T>,
) {
  const session = await currentSession(headers);
  return session
    ? duringSession(session.account.accountId, session.sessionId, work)
    : null;
}

import { audience as readAudience } from "./adapters/database.js";
/** Every account with a confirmed contact, the author's own and the combined ones. */
export function audience() {
  return readAudience();
}
