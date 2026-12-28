import type { Topics } from "./interests.js";
import { matching } from "./interests.js";
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { communitySettings } from "../../../../../packages/contracts/community.js";
import { messageChannel } from "../../../../../packages/contracts/message-channels.js";
import {
  messageApproval,
  type MessageApproval,
  type MessageCommand,
  type MessageDraft,
} from "../../../../../packages/contracts/communications.js";
import {
  confirmedTelegramAccount,
  isAuthor,
  linkedRecipients,
} from "../../identity/index.js";
import { purchasingAccounts } from "../../commerce/index.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { startedPeople } from "../../activity/index.js";
import { uploadMedia, validAssets } from "./assets.js";
import { reachable } from "./reach.js";

type Edition = {
  id: string;
  revision: number;
  draft: MessageDraft;
  cancelled: boolean;
  operation: string | null;
};
type Operation = Extract<MessageCommand, { operationId: string }>;
type Snapshot = { approval: MessageApproval; audience: string[] };
const ok = (view: Record<string, unknown>) => ({ status: 200, view });
const error = (status: number, error: string) => ({ status, view: { error } });
export const messageDigest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

function channel(bot: string, kind: "preview" | "publish") {
  const channels: unknown =
    bot === "controlled"
      ? { preview: "-100800000001", publish: "-100800000002" }
      : JSON.parse(process.env.TELEGRAM_MESSAGE_CHANNELS ?? "{}");
  const communities = communitySettings.parse(
    JSON.parse(process.env.COMMUNITY_SETTINGS ?? "{}"),
  );
  return messageChannel(
    kind,
    channels,
    communities.targets.map((t) => t.chat),
  );
}
async function edition(
  db: PoolClient,
  bot: string,
  id: string,
  revision?: number,
) {
  return (
    await db.query<Edition>(
      `SELECT m.id,m.revision,m.draft,m.cancelled_at IS NOT NULL AS cancelled,
  (SELECT operation_id FROM funnels.message_dispatch d WHERE d.id=m.id AND d.revision=m.revision AND approval IS NOT NULL) AS operation
  FROM funnels.message m WHERE bot=$1 AND id=$2 AND ($3::int IS NULL OR revision=$3)
  ORDER BY revision DESC LIMIT 1`,
      [bot, id, revision],
    )
  ).rows[0];
}

async function invalidate(db: PoolClient, current: Edition) {
  const keys = [current.id, current.revision];
  await db.query(
    "UPDATE funnels.message SET cancelled_at=clock_timestamp() WHERE id=$1 AND revision=$2 AND cancelled_at IS NULL",
    keys,
  );
  await db.query(
    "UPDATE funnels.approval SET invalidated_at=clock_timestamp() WHERE id=$1 AND revision=$2 AND invalidated_at IS NULL",
    keys,
  );
  await db.query(
    `UPDATE funnels.delivery SET state='suppressed',settled_at=clock_timestamp()
 WHERE state='pending' AND operation_id IN (SELECT operation_id FROM funnels.message_dispatch WHERE id=$1 AND revision=$2)`,
    keys,
  );
}

async function snapshot(
  topics: Topics,
  db: PoolClient,
  bot: string,
  item: Edition,
  token: string,
): Promise<Snapshot | undefined> {
  const { id, revision, draft } = item;
  const { sendAt, target } = draft;
  const destination =
    target.kind === "channel" ? channel(bot, "publish") : "broadcast";
  if (!destination) return;
  let audience =
    target.kind === "channel"
      ? [destination]
      : (
          await db.query<{ id: string }>(
            `SELECT p.id FROM unnest($2::text[]) AS p(id)
  LEFT JOIN funnels.contact c ON c.bot=$1 AND c.id=p.id
  WHERE ${reachable} AND ($3::text[] IS NULL OR p.id=ANY($3))
  ORDER BY p.id`,
            [
              bot,
              await startedPeople((s, p) => db.query(s, p), bot),
              target.recipients === "all" ? null : target.recipients,
            ],
          )
        ).rows.map((r) => r.id);
  audience = await matching(topics, db, bot, target, audience);
  if (target.kind === "broadcast" && target.offerId && audience.length) {
    const query: TransactionQuery = (s, p) => db.query(s, p);
    const chats = new Set(audience);
    const linked = (await linkedRecipients(query, bot)).filter((r) =>
      chats.has(r.telegram_id),
    );
    const buyers = await purchasingAccounts(
      query,
      linked.map((r) => r.account_id),
      target.offerId,
    );
    for (const row of linked)
      if (buyers.has(row.account_id)) chats.delete(row.telegram_id);
    audience = audience.filter((id) => chats.has(id));
  }
  if (!audience.length) return;
  const approval = messageApproval.parse({
    token,
    id,
    revision,
    digest: messageDigest([bot, id, revision, draft, destination]),
    destination,
    audience: audience.length,
    audienceDigest: messageDigest(audience),
    ...(target.kind === "broadcast" ? { eligible: audience } : {}),
    sendAt,
  });
  return { audience, approval };
}

// A replay can read the original result, but never refreshes the audience or
// reopens an operation. Bind it to the same author and complete request.
async function replay(
  db: PoolClient,
  bot: string,
  actor: string,
  command: Operation,
) {
  const prior = (
    await db.query<{ same: boolean }>(
      `SELECT o.bot=$2 AND o.request=$3::jsonb AND d.actor=$4 AS same
  FROM funnels.operation o LEFT JOIN funnels.message_dispatch d ON d.operation_id=o.id WHERE o.id=$1`,
      [command.operationId, bot, JSON.stringify(command), actor],
    )
  ).rows[0];
  if (prior)
    return prior.same
      ? ok({ operationId: command.operationId })
      : error(409, "operation_conflict");
  return;
}

async function enqueue(
  db: PoolClient,
  bot: string,
  actor: string,
  item: Edition,
  command: Operation,
  recipients: string[],
  destination: string,
) {
  const { operationId } = command;
  const trial = command.action === "trial";
  const target = item.draft.target;
  const mode =
    trial && command.target === "preview"
      ? "preview"
      : !trial && target.kind === "channel"
        ? "publish"
        : undefined;
  await db.query(
    "INSERT INTO funnels.operation(id,bot,action,request) VALUES($1,$2,$3,$4)",
    [operationId, bot, trial ? "test" : "broadcast", JSON.stringify(command)],
  );
  await db.query(
    `INSERT INTO funnels.message_dispatch(operation_id,id,revision,actor,approval,target) VALUES($1,$2,$3,$4,$5,$6)`,
    [
      operationId,
      item.id,
      item.revision,
      actor,
      trial ? null : command.approval.token,
      destination,
    ],
  );
  // A person who pressed a plain start has no contact of the funnels yet.
  if (!mode)
    await db.query(
      "INSERT INTO funnels.contact(bot,id) SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING",
      [bot, recipients],
    );
  await db.query(
    `INSERT INTO funnels.delivery(id,bot,operation_id,kind,body,contact_id,channel_id,due_at,offer_id)
    SELECT gen_random_uuid(),$1,$2,'broadcast',$3,
       CASE WHEN NOT $4 THEN recipient END,CASE WHEN $4 THEN recipient END,coalesce($5::timestamptz,statement_timestamp()),$6
    FROM unnest($7::text[]) recipient`,
    [
      bot,
      operationId,
      JSON.stringify({ ...item.draft.body, channel: mode }),
      !!mode,
      trial ? null : item.draft.sendAt,
      !trial && target.kind === "broadcast" ? target.offerId : null,
      recipients,
    ],
  );
  return ok({ operationId });
}

async function confirm(
  topics: Topics,
  db: PoolClient,
  bot: string,
  actor: string,
  item: Edition,
  command: Extract<Operation, { action: "confirm" }>,
) {
  const { approval } = command;
  const original = (
    await db.query<{ audience: string[] }>(
      `SELECT audience FROM funnels.approval
   WHERE token=$1 AND actor=$2 AND id=$3 AND revision=$4 AND summary=$5::jsonb AND invalidated_at IS NULL
   FOR UPDATE`,
      [approval.token, actor, item.id, item.revision, JSON.stringify(approval)],
    )
  ).rows[0];
  if (!original) return error(409, "stale_approval");
  const next = await snapshot(topics, db, bot, item, approval.token);
  if (
    !next ||
    next.approval.digest !== approval.digest ||
    next.approval.audienceDigest !== approval.audienceDigest ||
    messageDigest(original.audience) !== approval.audienceDigest
  ) {
    await db.query(
      "UPDATE funnels.approval SET invalidated_at=clock_timestamp() WHERE token=$1",
      [approval.token],
    );
    return error(409, "stale_approval");
  }
  if (item.draft.sendAt && Date.parse(item.draft.sendAt) <= Date.now())
    return error(409, "schedule_elapsed");
  return enqueue(
    db,
    bot,
    actor,
    item,
    command,
    original.audience,
    approval.destination,
  );
}

export async function messageCommand(
  topics: Topics,
  db: PoolClient,
  bot: string,
  actor: string,
  owner: string | undefined,
  command: MessageCommand,
  deliveryRights: { send: boolean; trial: boolean },
) {
  if (command.action === "uploadMedia") {
    const asset = await uploadMedia(db, bot, command);
    return asset ? ok({ asset }) : error(400, "invalid_media");
  }
  if (command.action === "messages") {
    const messages = (
      await db.query(
        `SELECT id,revision,draft->>'title' AS title,draft->'target'->>'kind' AS target,
 draft->>'sendAt' AS "sendAt",cancelled_at IS NOT NULL AS cancelled,
 (SELECT operation_id FROM funnels.message_dispatch d WHERE d.id=latest.id AND d.revision=latest.revision AND approval IS NOT NULL) AS operation
 FROM (SELECT DISTINCT ON(id) * FROM funnels.message WHERE bot=$1 ORDER BY id,revision DESC) latest
 ORDER BY saved_at DESC`,
        [bot],
      )
    ).rows;
    return ok({ messages });
  }
  if (command.action === "message") {
    const item = await edition(db, bot, command.id, command.revision);
    if (!item) return error(404, "draft_not_found");
    const history = (
      await db.query(
        `SELECT revision,saved_at AS "savedAt",draft->>'title' AS title FROM funnels.message
 WHERE id=$1 AND bot=$2 ORDER BY revision DESC`,
        [command.id, bot],
      )
    ).rows;
    return ok({ ...item, history });
  }
  if ("operationId" in command) {
    const prior = await replay(db, bot, actor, command);
    if (prior) return prior;
  }
  const current = await edition(db, bot, command.id);
  if ((current?.revision ?? 0) !== command.expectedRevision)
    return error(409, "stale_draft");
  if (command.action === "compose") {
    // Replacing a revision also cancels its pending deliveries. Recheck under
    // the same transaction lock used by confirmation and final dispatch.
    if (current && (!deliveryRights.send || !deliveryRights.trial)) {
      const protectedDelivery = await db.query(
        `SELECT FROM funnels.message_dispatch d
        JOIN funnels.delivery q ON q.operation_id=d.operation_id
        WHERE d.id=$1 AND d.revision=$2 AND q.state IN ('pending','sending')
          AND NOT CASE WHEN d.approval IS NULL THEN $3::boolean ELSE $4::boolean END LIMIT 1`,
        [
          current.id,
          current.revision,
          deliveryRights.trial,
          deliveryRights.send,
        ],
      );
      if (protectedDelivery.rowCount) return error(403, "permission_required");
    }
    if (!(await validAssets(db, bot, command.draft.body.media ?? [])))
      return error(422, "invalid_media");
    const revision = command.expectedRevision + 1;
    const saved = await db.query(
      "INSERT INTO funnels.message (id,revision,bot,draft,author) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
      [command.id, revision, bot, JSON.stringify(command.draft), actor],
    );
    if (!saved.rowCount) return error(409, "stale_draft");
    if (current) await invalidate(db, current);
    return ok({ id: command.id, revision });
  }
  if (!current) return error(404, "draft_not_found");
  if (command.action === "cancelMessage") {
    await invalidate(db, current);
    return ok({ cancelled: true });
  }
  if (current.cancelled) return error(409, "message_cancelled");
  if (!(await validAssets(db, bot, current.draft.body.media ?? [])))
    return error(422, "invalid_media");
  if (command.action === "trial") {
    const address =
      command.target === "owner" ? owner : channel(bot, "preview");
    if (!address)
      return error(
        409,
        command.target === "owner"
          ? "owner_telegram_required"
          : "channel_unavailable",
      );
    return enqueue(db, bot, actor, current, command, [address], address);
  }
  if (current.operation) return error(409, "already_confirmed");
  if (command.action === "confirm")
    return confirm(topics, db, bot, actor, current, command);
  if (current.draft.sendAt && Date.parse(current.draft.sendAt) <= Date.now())
    return error(409, "schedule_elapsed");
  const plan = await snapshot(topics, db, bot, current, randomUUID());
  if (!plan)
    return error(
      409,
      current.draft.target.kind === "channel"
        ? "channel_unavailable"
        : "empty_audience",
    );
  await db.query(
    "UPDATE funnels.approval SET invalidated_at=clock_timestamp() WHERE id=$1 AND revision=$2 AND actor=$3 AND invalidated_at IS NULL",
    [current.id, current.revision, actor],
  );
  await db.query(
    `INSERT INTO funnels.approval(token,id,revision,actor,summary,audience) VALUES($1,$2,$3,$4,$5,$6)`,
    [
      plan.approval.token,
      current.id,
      current.revision,
      actor,
      JSON.stringify(plan.approval),
      plan.audience,
    ],
  );
  return ok({ draft: current.draft, approval: plan.approval });
}

// Recheck the version and destination at the dispatch boundary, including
// reservations which predate a cancellation, a relink or a configuration change.
export async function activeMessage(
  topics: Topics,
  db: PoolClient,
  bot: string,
  operation: string | null,
  contact: string,
  room: string | null,
) {
  if (!operation) return;
  const row = (
    await db.query<{
      actor: string;
      trial: boolean;
      target: string;
      draft: MessageDraft;
      cancelled: boolean;
    }>(
      `SELECT m.draft,d.actor,d.approval IS NULL AS trial,d.target,m.cancelled_at IS NOT NULL AS cancelled
 FROM funnels.message_dispatch d JOIN funnels.message m ON d.id=m.id AND d.revision=m.revision
 WHERE d.operation_id=$1 AND m.bot=$2 FOR SHARE OF m`,
      [operation, bot],
    )
  ).rows[0];
  if (
    !row ||
    row.cancelled ||
    !(await isAuthor(row.actor, (q, p) => db.query(q, p)))
  )
    return false;
  if (room)
    return (
      room === row.target &&
      room === channel(bot, row.trial ? "preview" : "publish")
    );
  if (row.trial)
    return (
      contact === row.target &&
      (await confirmedTelegramAccount(
        (q, p) => db.query(q, p),
        bot,
        contact,
      )) === row.actor
    );
  return (
    row.target === "broadcast" &&
    (await matching(topics, db, bot, row.draft.target, [contact])).length ===
      1 &&
    !!(
      await db.query(
        `SELECT FROM funnels.contact WHERE bot=$1 AND id=$2 AND ${reachable}
 AND (unsubscribed_at IS NULL OR unsubscribed_at < (SELECT created_at FROM funnels.operation WHERE id=$3)) FOR SHARE`,
        [bot, contact, operation],
      )
    ).rowCount
  );
}
