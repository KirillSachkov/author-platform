import { createHmac, randomInt, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  contactBegin,
  contactId,
  contactProof,
  mergeConsent,
  type ContactBegin,
} from "../../../../../packages/contracts/contact.js";
import {
  combineBuyers,
  reviewResponse,
  type ContactSession,
  type MergeChange,
} from "./merge.js";
import type { ContactResult } from "../../../../../packages/contracts/contact-result.js";
import {
  identityTransaction as transaction,
  emailLock,
  withDeliveryReservation,
} from "./database.js";
import { cabinetLink, codeNote, sendContactMail } from "./mail.js";
import {
  beginTelegram,
  botIdentity,
  contactBotDestination,
  pinConflictingLink,
} from "./telegram.js";

type Stage = ContactResult["state"];
interface Change extends MergeChange {
  current_method: ContactBegin["current"];
  stage: Stage;
  session_id: string;
  otp_hash: string | null;
  telegram_attempt: string | null;
  expired: boolean;
}
function error(status: number, error: string) {
  return Response.json({ error }, { status });
}
function view(
  id: string,
  state: Stage,
  details?: { botUrl: string; confirmationCode: string },
) {
  return Response.json({ id, state, ...details });
}
function hashCode(id: string, stage: Stage, code: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("Missing identity secret");
  return createHmac("sha256", secret)
    .update([id, stage, code].join("/"))
    .digest("hex");
}
async function challenge(
  db: PoolClient,
  row: Change,
  stage: "current" | "next",
) {
  const method = stage === "current" ? row.current_method : row.kind;
  let attempt: string | null = null,
    hash: string | null = null;
  let details: { botUrl: string; confirmationCode: string } | undefined;
  if (method === "telegram") {
    const proof = await beginTelegram(
      stage === "current" ? "change-current" : "change-next",
      row.account_id,
      {},
      db,
    );
    attempt = proof.attemptId;
    details = {
      botUrl: proof.botUrl,
      confirmationCode: proof.confirmationCode,
    };
  } else {
    const address = stage === "current" ? row.old_email : row.new_email;
    if (!address) throw new Error("Missing confirmation address");
    const otp = String(randomInt(1000000)).padStart(6, "0");
    hash = hashCode(row.id, stage, otp);
    const result = await withDeliveryReservation(
      "contact/",
      address,
      async () => {
        const purpose =
          stage === "next"
            ? "Подтверждение новой почты"
            : {
                email: "Смена почты",
                telegram: row.old_telegram
                  ? "Замена Telegram"
                  : "Привязка Telegram",
                unlink: "Отвязка Telegram",
              }[row.kind];
        await sendContactMail(address, {
          subject: purpose,
          parts: [
            { code: otp },
            "Введи этот код в кабинете, чтобы подтвердить изменение.",
            { note: codeNote },
          ],
        });
      },
    );
    if (result !== "delivered")
      return result === "limited"
        ? error(429, "rate_limited")
        : error(503, "delivery_failed");
  }
  await db.query(
    "UPDATE identity.contact_change SET stage=$2, otp_hash=$3, telegram_attempt=$4, failures=0,expires=now()+interval '5 minutes' WHERE id=$1",
    [row.id, stage, hash, attempt],
  );
  return view(row.id, stage, details);
}

async function begin(
  db: PoolClient,
  actor: ContactSession,
  input: ContactBegin,
) {
  await db.query(
    "DELETE FROM identity.contact_change WHERE expires < now()-interval '1 day'",
  );
  const {
    rows: [row],
  } = await db.query<Change>(
    `
    INSERT INTO identity.contact_change(id,account_id,bot,kind,current_method,old_email,old_telegram,new_email,initial_version,session_id,target_id,target_version)
    SELECT $1,u.id,$3,$4,$5,u.email,t.telegram_id,$6,u.contact_version,$7,other.id,other.contact_version FROM identity."user" u
    LEFT JOIN identity."user" other ON other.email=$6
    LEFT JOIN identity.telegram_link t ON t.account_id=u.id AND t.bot=$3
    WHERE u.id=$2 AND (u."emailVerified" OR
      (u.email IS NULL AND t.telegram_id IS NOT NULL AND $4='email' AND $5='telegram')) RETURNING *`,
    [
      randomUUID(),
      actor.accountId,
      botIdentity(),
      input.kind,
      input.current,
      input.kind === "email" ? input.email : null,
      actor.sessionId,
    ],
  );
  if (!row) return error(401, "sign_in_required");
  if (
    (!row.old_telegram &&
      (input.current === "telegram" || input.kind === "unlink")) ||
    (input.kind === "telegram" &&
      input.fromLink &&
      !(await pinConflictingLink(db, row.id, input.fromLink))) ||
    row.new_email === row.old_email
  ) {
    await db.query("DELETE FROM identity.contact_change WHERE id=$1", [row.id]);
    return error(409, "conflict");
  }
  const result = await challenge(db, row, "current");
  if (!result.ok)
    await db.query("DELETE FROM identity.contact_change WHERE id=$1", [row.id]);
  return result;
}
async function terminal(
  db: PoolClient,
  row: Change,
  state: "conflict" | "cancelled",
) {
  await db.query(
    "UPDATE identity.contact_change SET stage=$2,otp_hash=NULL,preview=NULL,confirmation=NULL,facts_hash=NULL WHERE id=$1",
    [row.id, state],
  );
  if (row.telegram_attempt)
    await db.query(
      "UPDATE identity.telegram_attempt SET state='cancelled' WHERE id=$1 AND state IN ('approved','pending')",
      [row.telegram_attempt],
    );
  return state === "conflict" ? error(409, state) : view(row.id, state);
}
async function finish(
  db: PoolClient,
  row: Change,
  nextTelegram: string | null,
) {
  // A sign-in through the former address finishes first, so its session is seen below.
  for (const email of [row.old_email, row.new_email].sort())
    if (email) await db.query(emailLock, [email]);
  const account = await db.query(
    `SELECT 1 FROM identity."user" WHERE id=$1 AND email IS NOT DISTINCT FROM $2 AND contact_version=$3 FOR UPDATE`,
    [row.account_id, row.old_email, row.initial_version],
  );
  const link = await db.query<{ telegram_id: string }>(
    "SELECT telegram_id FROM identity.telegram_link WHERE account_id=$1 AND bot=$2 FOR UPDATE",
    [row.account_id, row.bot],
  );
  if (
    !account.rowCount ||
    (link.rows[0]?.telegram_id ?? null) !== row.old_telegram ||
    (row.kind === "telegram" && nextTelegram === row.old_telegram)
  )
    return terminal(db, row, "conflict");
  await db.query("SAVEPOINT apply_contact");
  try {
    if (row.kind === "email") {
      await db.query(
        'UPDATE identity."user" SET email=$2,"emailVerified"=true,"updatedAt"=now() WHERE id=$1',
        [row.account_id, row.new_email],
      );
      if (row.old_email)
        await db.query(
          "INSERT INTO identity.contact_notification(change_id,recipient) VALUES($1,$2)",
          [row.id, row.old_email],
        );
    } else if (!row.old_telegram) {
      await db.query(
        "INSERT INTO identity.telegram_link(account_id,bot,telegram_id) VALUES($1,$2,$3)",
        [row.account_id, row.bot, nextTelegram],
      );
    } else {
      if (row.kind === "unlink")
        await db.query(
          "DELETE FROM identity.telegram_link WHERE account_id=$1 AND bot=$2",
          [row.account_id, row.bot],
        );
      else
        await db.query(
          "UPDATE identity.telegram_link SET telegram_id=$3 WHERE account_id=$1 AND bot=$2",
          [row.account_id, row.bot, nextTelegram],
        );
      await db.query(
        "INSERT INTO identity.membership_reconciliation(change_id,account_id,bot,previous_telegram,next_telegram) VALUES($1,$2,$3,$4,$5)",
        [row.id, row.account_id, row.bot, row.old_telegram, nextTelegram],
      );
    }
  } catch (err) {
    if (!(err instanceof Error && "code" in err && err.code === "23505"))
      throw err;
    await db.query("ROLLBACK TO SAVEPOINT apply_contact");
    return terminal(db, row, "conflict");
  }
  await db.query(
    'UPDATE identity."user" SET contact_version=contact_version+1 WHERE id=$1',
    [row.account_id],
  );
  // Whoever holds a session opened through the former contact loses it with that contact.
  if (row.kind === "email" ? row.old_email : row.old_telegram)
    await db.query(
      'DELETE FROM identity.session WHERE "userId"=$1 AND id<>$2',
      [row.account_id, row.session_id],
    );
  await db.query(
    "UPDATE identity.contact_change SET stage='done',otp_hash=NULL WHERE id=$1",
    [row.id],
  );
  return view(row.id, "done");
}
async function advance(
  db: PoolClient,
  actor: ContactSession,
  action: string,
  id: string,
  code?: string,
  confirmation?: string,
) {
  const {
    rows: [row],
  } = await db.query<Change>(
    "SELECT *,expires<=clock_timestamp() AS expired FROM identity.contact_change WHERE id=$1 AND account_id=$2 AND bot=$3 AND session_id=$4 FOR UPDATE",
    [id, actor.accountId, botIdentity(), actor.sessionId],
  );
  if (!row) return error(403, "forbidden");
  if (
    row.stage === "done" ||
    row.stage === "merged" ||
    row.stage === "cancelled" ||
    row.stage === "conflict"
  )
    return action === "status" ? view(id, row.stage) : error(409, row.stage);
  if (row.expired) return error(409, "expired");
  if (action === "cancel") return terminal(db, row, "cancelled");
  if (row.stage === "review") {
    if (action === "status") return reviewResponse(row);
    if (action !== "merge" || row.confirmation !== confirmation)
      return error(409, "conflict");
    return (
      (await combineBuyers(db, actor, row, true)) ??
      terminal(db, row, "conflict")
    );
  }
  let tg: string | null = null;
  if (row.telegram_attempt) {
    const {
      rows: [attempt],
    } = await db.query<{
      state: string;
      telegram_id: string | null;
      target_id: string | null;
      target_version: number | null;
      expired: boolean;
    }>(
      "SELECT state,telegram_id,target_id,target_version,expires<=clock_timestamp() AS expired FROM identity.telegram_attempt WHERE id=$1 AND bot=$2 FOR UPDATE",
      [row.telegram_attempt, row.bot],
    );
    if (!attempt || attempt.expired) return error(409, "expired");
    if (attempt.state === "cancelled") return error(409, "cancelled");
    if (action !== "status" && attempt.state !== "approved")
      return error(409, "pending");
    tg = attempt.telegram_id;
    if (row.stage === "next" && action !== "status") {
      if (
        row.target_id &&
        (row.target_id !== attempt.target_id ||
          row.target_version !== attempt.target_version ||
          row.next_telegram !== tg)
      )
        return terminal(db, row, "conflict");
      row.target_id = attempt.target_id;
      row.target_version = attempt.target_version;
      row.next_telegram = tg;
    }
  }
  if (action === "status")
    return view(
      id,
      row.stage,
      row.telegram_attempt
        ? contactBotDestination(row.telegram_attempt)
        : undefined,
    );
  if (action !== row.stage) return error(409, "pending");
  if (
    !row.telegram_attempt &&
    (!code || row.otp_hash !== hashCode(id, row.stage, code))
  ) {
    await db.query(
      "UPDATE identity.contact_change SET failures=failures+1,stage=CASE WHEN failures>=2 THEN 'cancelled' ELSE stage END WHERE id=$1",
      [id],
    );
    return error(400, "invalid_code");
  }
  if (
    row.stage === "current" &&
    row.current_method === "telegram" &&
    tg !== row.old_telegram
  )
    return terminal(db, row, "conflict");
  const result =
    row.stage === "current" && row.kind !== "unlink"
      ? await challenge(db, row, "next")
      : row.target_id
        ? ((await combineBuyers(db, actor, row, false)) ??
          (await terminal(db, row, "conflict")))
        : await finish(db, row, tg);
  if (result.ok && row.telegram_attempt)
    await db.query(
      "UPDATE identity.telegram_attempt SET state='consumed' WHERE id=$1",
      [row.telegram_attempt],
    );
  return result;
}
export async function contactRequest(
  actor: ContactSession,
  action: string,
  body: unknown,
) {
  if (action === "begin") {
    const parsed = contactBegin.safeParse(body);
    return parsed.success
      ? transaction((db) => begin(db, actor, parsed.data))
      : error(400, "invalid_request");
  }
  if (action === "merge") {
    const parsed = mergeConsent.safeParse(body);
    if (!parsed.success) return error(400, "invalid_request");
    return transaction((db) =>
      advance(
        db,
        actor,
        action,
        parsed.data.id,
        undefined,
        parsed.data.confirmation,
      ),
    );
  }
  if (action === "cancel" || action === "status") {
    const parsed = contactId.safeParse(body);
    return parsed.success
      ? transaction((db) => advance(db, actor, action, parsed.data.id))
      : error(400, "invalid_request");
  }
  if (action !== "next" && action !== "current") return error(404, "not_found");
  const parsed = contactProof.safeParse(body);
  if (!parsed.success) return error(400, "invalid_code");
  const { id, code } = parsed.data;
  const response = await transaction((db) =>
    advance(db, actor, action, id, code),
  );
  if (response.ok && action === "next") {
    // Attempt delivery once after commit, including on a light stand.
    // The worker owns subsequent retries for any undelivered notice.
    deliverContactNotification(id).catch(() =>
      console.error("Contact notification deferred"),
    );
  }
  return response;
}

export function deliverContactNotification(changeId?: string) {
  return transaction(async (db) => {
    const {
      rows: [notice],
    } = await db.query<{ change_id: string; recipient: string }>(
      "SELECT * FROM identity.contact_notification WHERE retry_after<=now() AND ($1::uuid IS NULL OR change_id=$1) ORDER BY retry_after LIMIT 1 FOR UPDATE SKIP LOCKED",
      [changeId ?? null],
    );
    if (!notice) return;
    try {
      await sendContactMail(notice.recipient, {
        subject: "Почта кабинета изменена",
        parts: [
          "Для входа в твой кабинет теперь используется новый подтверждённый адрес.",
          {
            button: { label: "Открыть кабинет", url: cabinetLink("/account") },
          },
        ],
      });
    } catch {
      await db.query(
        "UPDATE identity.contact_notification SET retry_after=now()+interval '1 minute' WHERE change_id=$1",
        [notice.change_id],
      );
      return;
    }
    await db.query(
      "DELETE FROM identity.contact_notification WHERE change_id=$1",
      [notice.change_id],
    );
  });
}
