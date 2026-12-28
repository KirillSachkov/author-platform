import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { broadcastReport } from "./broadcast-report.js";
import type { Topics } from "./interests.js";
import { sourceReport } from "./interests.js";
import { confirmedTelegramAccount, isAuthor } from "../../identity/index.js";
import { activeMessage, messageCommand } from "./messages.js";
import { validAssets, readMedia } from "./assets.js";
import { workshopLink } from "./workshop-token.js";
import { liveAtDispatch, dueReminders } from "./live.js";
import { newsAtDispatch, type PublicationCourses } from "./announcements.js";
import { Pool, type PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import {
  channelButton,
  formatTelegram,
} from "../../../../../packages/contracts/funnels.js";
import type {
  FunnelCommand,
  FunnelDraft,
  FunnelEvent,
  FunnelDelivery,
  FunnelOutcome,
} from "../../../../../packages/contracts/funnels.js";
import {
  preparePublication,
  confirmPublication,
  materialStatistics,
} from "../../access/index.js";
import { publishedLessonSummaries } from "../../materials/index.js";
import { knownContact } from "../../activity/index.js";
import { reachable } from "./reach.js";
import { matchesBranch } from "./branches.js";
import { answerWaitlist, resumeWaitlist, stopWaitlist } from "./waitlist.js";
import { validateGraph } from "../graph.js";
import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";

export const pool = guarded(new Pool(poolSettings(3)));
type Db = PoolClient;
type Command = FunnelCommand;
type DraftRow = { slug: string; revision: number; content: FunnelDraft };
type Participation = {
  id: string;
  bot: string;
  contact_id: string;
  version_id: string | null;
  operation_id: string | null;
  source_tag?: string | null;
  content: FunnelDraft;
};
type Version = DraftRow & { id: string; stopped_at: Date | null };
type Delivery = {
  id: string;
  contact_id: string;
  participation_id: string | null;
  step_id: string | null;
  entry_update_id: string | null;
  offer_id: string | null;
  state: string;
  kind: "material" | "step" | "service" | "broadcast";
  body: Omit<FunnelDelivery, "id" | "chat">;
};
type ReservedDelivery = Delivery & {
  operation_id: string | null;
  channel_id: string | null;
  offer_source: string | null;
  event_id: string | null;
  event_notice: "announce" | "start" | "reminder" | null;
  announcement_id: string | null;
  recipient_account: string | null;
};
type Purchased = (
  query: TransactionQuery,
  telegramId: string,
  offerId: string,
) => Promise<boolean>;
type Result = { status: number; view: Record<string, unknown> };

const ok = (view: Result["view"]): Result => ({ status: 200, view });
const error = (status: number, error: string): Result => ({
  status,
  view: { error },
});

async function transaction<T>(run: (db: Db) => Promise<T>, queue = true) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Preference, stop and first dispatch claim are ordered across processes.
    if (queue) await db.query("SELECT pg_advisory_xact_lock(350017)");
    const result = await run(db);
    await db.query("COMMIT");
    return result;
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }
}

export async function knownSource(tag: string) {
  return (
    (
      await pool.query<{ tag: string }>(
        "SELECT tag FROM funnels.source WHERE tag=$1",
        [tag],
      )
    ).rows[0]?.tag ?? null
  );
}

export function privateMedia(bot: string, id: string, delivery?: string) {
  return readMedia(pool, bot, id, delivery);
}

async function readDraft(db: Db, slug: string, revision?: number) {
  if (revision !== undefined)
    return (
      await db.query<DraftRow>(
        "SELECT * FROM funnels.draft_history WHERE slug=$1 AND revision=$2",
        [slug, revision],
      )
    ).rows[0];
  return (
    await db.query<DraftRow>("SELECT * FROM funnels.draft WHERE slug = $1", [
      slug,
    ])
  ).rows[0];
}

async function enqueue(
  db: Db,
  job: {
    id?: string;
    bot: string;
    contact: string;
    kind: "material" | "step" | "service" | "broadcast";
    body: Delivery["body"];
    delay?: number;
    participation?: string;
    operation?: string | null;
    step?: string;
    entryUpdateId?: number | string | null;
    offerId?: string | undefined;
  },
) {
  await db.query(
    `INSERT INTO funnels.delivery
       (id, contact_id, participation_id, operation_id, step_id, kind, body, due_at, bot, entry_update_id, offer_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp() + $8::integer * interval '1 second',$9,$10,$11)
     ON CONFLICT (participation_id, step_id) DO NOTHING`,
    [
      job.id ?? randomUUID(),
      job.contact,
      job.participation,
      job.operation,
      job.step,
      job.kind,
      JSON.stringify(job.body),
      job.delay ?? 0,
      job.bot,
      job.entryUpdateId,
      job.offerId,
    ],
  );
}

async function enqueueStep(
  db: Db,
  participation: Participation,
  stepId: string,
  entryUpdate: string | null,
) {
  const step = participation.content.steps.find(({ id }) => id === stepId);
  if (!step) throw new Error("Published chain has no such step");
  await enqueue(db, {
    bot: participation.bot,
    contact: participation.contact_id,
    kind: "step",
    participation: participation.id,
    operation: participation.operation_id,
    step: stepId,
    entryUpdateId: entryUpdate,
    offerId: participation.operation_id ? undefined : step.offerId,
    delay: participation.operation_id ? 0 : step.delaySeconds,
    body: {
      text: step.text,
      format: step.format,
      media: step.media,
      buttons: step.buttons,
      previewOffer: participation.operation_id ? step.offerId : undefined,
      choices: step.choices?.map(({ label }) => label),
      waitlist: step.waitlist && {
        step: "show",
        label: step.waitlist.label,
        source: participation.source_tag ?? undefined,
      },
    },
  });
}

async function registerContact(db: Db, bot: string, id: string) {
  const { rowCount } = await db.query(
    "INSERT INTO funnels.contact(bot,id) VALUES ($1,$2) ON CONFLICT DO NOTHING",
    [bot, id],
  );
  return !!rowCount;
}

async function subscribe(db: Db, bot: string, id: string) {
  await db.query(
    "UPDATE funnels.contact SET subscribed_at=clock_timestamp() WHERE bot=$1 AND id=$2",
    [bot, id],
  );
}

async function seen(db: Db, bot: string, id: string) {
  await db.query(
    "UPDATE funnels.contact SET seen_entry_at=coalesce(seen_entry_at,clock_timestamp()) WHERE bot=$1 AND id=$2",
    [bot, id],
  );
}

const channelLine =
  "\n[" + channelButton.label + " · " + channelButton.url + "]";

async function previewDelivery(draft: FunnelDraft) {
  const { material } = draft;
  if (draft.singleMessage) {
    const card = draft.steps[0]!;
    const text = card.format ? formatTelegram(card.text)!.text : card.text;
    const button =
      "app" in material
        ? material.app.label + " · " + material.app.url
        : "Открыть материал · личная ссылка";
    return [text + "\n[" + button + "]" + channelLine];
  }
  if ("content" in material) return [material.title + channelLine];
  const ids = publications(material);
  const titles = await publishedLessonSummaries(ids);
  return ids.map(
    (id, i) =>
      publicationText(
        titles.find((t) => t.id === id)?.title,
        i,
        ids.length,
        "[личная ссылка]",
      ) + channelLine,
  );
}
function publicationText(
  title: string | undefined,
  index: number,
  total: number,
  link: string,
) {
  return (
    (total > 1
      ? "Урок " + String(index + 1) + " из " + String(total) + "\n"
      : "") +
    (title ? title.slice(0, 200) + "\n" : "") +
    "Открыть материал\n" +
    link
  );
}
function publicationLink(materialId: string, token?: string) {
  const url = new URL(
    "/lessons/" + materialId,
    process.env.RECOVERY_PUBLIC_ORIGIN ||
      process.env.BETTER_AUTH_URL ||
      "http://localhost",
  );
  if (token) url.searchParams.set("delivery", token);
  return url.href;
}
function publications(material: FunnelDraft["material"]) {
  return "publicationId" in material
    ? [material.publicationId, ...(material.following ?? [])]
    : [];
}

// Only released versions count. Stopping delivery must not promote a handout.
export async function funnelPublications() {
  const { rows } = await pool.query<Pick<FunnelDraft, "material">>(
    "SELECT DISTINCT content->'material' AS material FROM funnels.version WHERE content->'material' ? 'publicationId'",
  );
  return new Set(
    rows.flatMap(({ material }) =>
      publications(material).map((id) => id.toLowerCase()),
    ),
  );
}

async function checkStepAssets(db: Db, bot: string, draft: FunnelDraft) {
  const valid = await validAssets(
    db,
    bot,
    draft.steps.flatMap((step) => step.media ?? []),
    draft.singleMessage && !("app" in draft.material),
  );
  return valid ? undefined : error(422, "invalid_media");
}

async function selectedPublications(ids: string[]) {
  const titles = ids.length ? await publishedLessonSummaries(ids) : [];
  const reason =
    titles.length !== ids.length
      ? "publication_required"
      : titles.some((p) => !p.open && p.videoBlocks.length)
        ? "protected_video"
        : null;
  return { titles, reason } as const;
}
async function readiness(draft: FunnelDraft) {
  const { reason } = await selectedPublications(publications(draft.material));
  if (reason) return { valid: false, reason } as const;
  if (!validateGraph(draft))
    return { valid: false, reason: "invalid_graph" } as const;
  return { valid: true } as const;
}

async function enqueueMaterials(
  db: Db,
  recipient: {
    bot: string;
    contact: string;
    participation?: string;
    operation?: string;
    entryUpdateId?: number;
  },
  draft: FunnelDraft,
  source?: string,
  stopped = false,
) {
  const { material } = draft;
  if ("app" in material) {
    const { text, format, media } = draft.steps[0]!;
    return enqueue(db, {
      ...recipient,
      ...(stopped
        ? {
            kind: "service",
            body: { text: "Выдача этого материала завершена." },
          }
        : {
            kind: "material",
            body: { text, format, media, app: material.app },
          }),
    });
  }
  if (!("publicationId" in material)) {
    return enqueue(db, {
      ...recipient,
      kind: "material",
      body: { text: material.title, document: material.content },
    });
  }
  const ids = publications(material);
  const { titles, reason } = await selectedPublications(ids);
  if (reason) stopped = true;
  let notified = false;
  for (const [index, publicationId] of ids.entries()) {
    const id = randomUUID();
    const token =
      source && !stopped
        ? await preparePublication(
            db,
            id,
            recipient.bot,
            recipient.contact,
            source,
            { ...material, publicationId },
          )
        : undefined;
    if (source && !token) {
      if (notified) continue;
      notified = true;
      await enqueue(db, {
        bot: recipient.bot,
        contact: recipient.contact,
        kind: "service",
        body: { text: "Выдача этого материала завершена." },
      });
      continue;
    }
    const card = draft.singleMessage ? draft.steps[0] : undefined;
    const link = publicationLink(publicationId, token);
    const body = card
      ? {
          text: card.text,
          format: card.format,
          media: card.media,
          materialUrl: link,
        }
      : {
          text: publicationText(
            titles.find((t) => t.id === publicationId)?.title,
            index,
            ids.length,
            link,
          ),
        };
    await enqueue(db, { ...recipient, id, kind: "material", body });
  }
}
async function receiveEntry(
  db: Db,
  bot: string,
  event: Extract<FunnelEvent, { action: "entry" }>,
  version: Version,
) {
  await seen(db, bot, event.telegramId);
  await enqueueMaterials(
    db,
    {
      bot,
      contact: event.telegramId,
      entryUpdateId: event.updateId,
    },
    version.content,
    event.source,
    !!version.stopped_at,
  );
}

// Called under the same queue lock as settlement and /stop. A completed
// introduction stays claimed, including after a later subscription.
async function introduce(
  db: Db,
  bot: string,
  chat: string,
  entry?: string | null,
) {
  const row = (
    await db.query<Participation & { entry: string }>(
      `
 WITH candidate AS (
 SELECT e.source_tag,e.update_id,v.content,v.id FROM funnels.event e
 JOIN funnels.source s ON s.tag=e.source_tag JOIN funnels.version v ON v.id=s.version_id
 JOIN funnels.contact c ON c.bot=e.bot AND c.id=e.contact_id
 JOIN funnels.delivery d ON d.bot=e.bot AND d.entry_update_id=e.update_id
 WHERE e.bot=$1 AND e.contact_id=$2 AND e.action='entry' AND ${reachable}
 AND NOT c.introduction_closed AND c.introduction IS NULL AND v.stopped_at IS NULL AND d.kind='material' AND d.state='delivered'
 AND ($3::bigint IS NULL OR e.update_id=$3)
 AND (SELECT count(*) FROM funnels.delivery x WHERE x.bot=e.bot AND x.entry_update_id=e.update_id
 AND x.kind='material' AND x.state='delivered')=1+coalesce(jsonb_array_length(v.content->'material'->'following'),0)
 ORDER BY d.settled_at DESC LIMIT 1
 ), started AS (
 INSERT INTO funnels.participation(id,bot,contact_id,source_tag,version_id,content)
 SELECT gen_random_uuid(),$1,$2,source_tag,id,content FROM candidate
 WHERE content->>'singleMessage' IS DISTINCT FROM 'true' ON CONFLICT DO NOTHING RETURNING *
 ) SELECT started.*,candidate.update_id AS entry FROM started,candidate`,
      [bot, chat, entry],
    )
  ).rows[0];
  if (!row) return;
  await db.query(
    "UPDATE funnels.contact SET introduction=$3 WHERE bot=$1 AND id=$2",
    [bot, chat, row.id],
  );
  await enqueueStep(db, row, row.content.first, row.entry);
}

async function activeParticipation(
  db: Db,
  id: string,
  lockPublication = false,
) {
  if (lockPublication)
    await db.query(
      `SELECT p.id FROM funnels.participation p
       JOIN funnels.contact c ON c.bot = p.bot AND c.id = p.contact_id
       JOIN funnels.version v ON v.id = p.version_id
       WHERE p.id = $1 FOR SHARE OF c, v`,
      [id],
    );
  const participant = (
    await db.query<Participation & { trial_author: string | null }>(
      `SELECT p.*,o.trial_author FROM funnels.participation p
     LEFT JOIN funnels.operation o ON o.id=p.operation_id AND o.bot=p.bot AND o.action='test'
     JOIN funnels.contact c ON c.bot = p.bot AND c.id = p.contact_id
     LEFT JOIN funnels.version v ON v.id = p.version_id
     WHERE p.id = $1 AND v.stopped_at IS NULL
       AND (p.operation_id IS NOT NULL OR (${reachable} AND NOT c.introduction_closed AND c.introduction=p.id))`,
      [id],
    )
  ).rows[0];
  if (participant?.operation_id) {
    const { bot, contact_id, trial_author } = participant;
    const query: TransactionQuery = (q, p) => db.query(q, p);
    if (
      !trial_author ||
      !(await isAuthor(trial_author, query)) ||
      (await confirmedTelegramAccount(query, bot, contact_id)) !== trial_author
    )
      return;
  }
  return participant;
}

async function choose(
  db: Db,
  bot: string,
  event: Extract<FunnelEvent, { action: "choose" }>,
) {
  const delivery = (
    await db.query<Delivery>(
      `SELECT * FROM funnels.delivery
     WHERE id = $1 AND bot = $2 AND contact_id = $3 AND kind = 'step'
       AND choice_taken_at IS NULL AND state IN ('sending', 'delivered', 'unknown')`,
      [event.deliveryId, bot, event.telegramId],
    )
  ).rows[0];
  if (!delivery?.participation_id) return;
  const participant = await activeParticipation(db, delivery.participation_id);
  const next = participant?.content.steps.find(
    ({ id }) => id === delivery.step_id,
  )?.choices?.[event.choice]?.next;
  if (!participant || !next) return;
  // A bound button tap is evidence that Telegram displayed the message.
  await db.query(
    `UPDATE funnels.delivery SET state = 'delivered', settled_at = COALESCE(settled_at, clock_timestamp()),
      choice_taken_at = clock_timestamp() WHERE id = $1`,
    [delivery.id],
  );
  await db.query(
    "UPDATE funnels.event SET delivery_id = $3, next_step = $4 WHERE bot = $1 AND update_id = $2",
    [bot, event.updateId, delivery.id, next],
  );
  await enqueueStep(db, participant, next, delivery.entry_update_id);
}

// The journal knows an entry and a tap. A tap on the waitlist belongs to no step.
function journalAction(event: FunnelEvent) {
  if (event.action === "workshop") return "entry";
  if (event.action === "waitlist")
    return event.step === "open" ? "entry" : "choose";
  return event.action;
}

export function receiveFunnelEvent(bot: string, event: FunnelEvent) {
  return transaction(async (db) => {
    const query: TransactionQuery = (q, p) => db.query(q, p);
    // The link of the chat is held before the journal, in the order of linking a cabinet.
    const account =
      event.action === "waitlist" ||
      event.action === "subscribe" ||
      event.action === "unsubscribe"
        ? await confirmedTelegramAccount(query, bot, event.telegramId)
        : undefined;
    const version =
      event.action === "entry"
        ? (
            await db.query<Version>(
              `SELECT v.* FROM funnels.source s JOIN funnels.version v ON v.id = s.version_id WHERE s.tag = $1`,
              [event.source],
            )
          ).rows[0]
        : undefined;
    // Telegram shows the notice only in an empty chat, so it is recorded as an explicit
    // consent only for a person this bot has never met.
    const known = await knownContact(query, bot, event.telegramId);
    const fresh = await registerContact(db, bot, event.telegramId);
    const consents =
      (event.action === "entry" || event.action === "waitlist") &&
      !!event.notice &&
      fresh &&
      !known;
    const preference =
      event.action === "subscribe" || event.action === "unsubscribe";
    const last = preference
      ? (
          await db.query<{ source_tag: string }>(
            `SELECT e.source_tag FROM funnels.event e JOIN funnels.delivery d ON d.bot=e.bot AND d.entry_update_id=e.update_id WHERE e.bot=$1 AND e.contact_id=$2 AND e.action='entry' AND d.kind='material' AND d.state='delivered' ORDER BY d.settled_at DESC LIMIT 1`,
            [bot, event.telegramId],
          )
        ).rows[0]
      : undefined;
    const recorded = await db.query(
      `INSERT INTO funnels.event(bot, update_id, contact_id, action, source_tag, occurred_at,preference_revision)
       VALUES ($1,$2,$3,$4,$5,COALESCE(to_timestamp($6::double precision),clock_timestamp()),$7)
       ON CONFLICT DO NOTHING`,
      [
        bot,
        event.updateId,
        event.telegramId,
        journalAction(event),
        version && event.action === "entry"
          ? event.source
          : (last?.source_tag ?? null),
        "messageDate" in event ? (event.messageDate ?? null) : null,
        consents ? event.notice : preference ? 1 : null,
      ],
    );
    if (!recorded.rowCount) return;
    switch (event.action) {
      case "workshop":
        return enqueue(db, {
          bot,
          contact: event.telegramId,
          kind: "service",
          body: {
            text:
              "Выбери эфир или запись. Это личная ссылка на сутки, не пересылай её.\n" +
              (await workshopLink(db, bot, event.telegramId)),
          },
        });
      case "waitlist":
        if (consents) await subscribe(db, bot, event.telegramId);
        return enqueue(db, {
          bot,
          contact: event.telegramId,
          kind: "service",
          body: await answerWaitlist(db, account, event),
        });
      case "entry":
        if (consents) await subscribe(db, bot, event.telegramId);
        if (version) await receiveEntry(db, bot, event, version);
        else
          await enqueue(db, {
            bot,
            contact: event.telegramId,
            kind: "service",
            body: { text: "Ссылка на материал недоступна." },
          });
        return;
      case "subscribe":
        await subscribe(db, bot, event.telegramId);
        await resumeWaitlist(db, event.telegramId, account);
        return introduce(db, bot, event.telegramId);
      case "unsubscribe":
        await db.query(
          "UPDATE funnels.contact SET subscribed_at=NULL,introduction_closed=introduction_closed OR introduction IS NOT NULL,unsubscribed_at = clock_timestamp() WHERE id = $1 AND bot = $2",
          [event.telegramId, bot],
        );
        await db.query(
          `UPDATE funnels.delivery SET state = 'suppressed', settled_at = clock_timestamp()
           WHERE contact_id = $1 AND bot = $2 AND state = 'pending' AND kind IN ('step','broadcast')
             AND NOT EXISTS (SELECT 1 FROM funnels.operation o WHERE o.id = operation_id AND o.action = 'test')`,
          [event.telegramId, bot],
        );
        await enqueue(db, {
          bot,
          contact: event.telegramId,
          kind: "service",
          body: { text: await stopWaitlist(db, event.telegramId, account) },
        });
        return;
      case "choose":
        return choose(db, bot, event);
    }
  });
}

async function commandOperation(
  db: Db,
  bot: string,
  command: Extract<Command, { action: "test" }>,
  actor: string,
  ownerTelegram: string | undefined,
) {
  const { operationId } = command;
  const request = JSON.stringify(command);
  const existing = (
    await db.query<{ same: boolean }>(
      "SELECT request = $2::jsonb AND bot = $3 AND trial_author=$4 AS same FROM funnels.operation WHERE id = $1",
      [operationId, request, bot, actor],
    )
  ).rows[0];
  if (existing)
    return existing.same
      ? ok({ operationId })
      : error(409, "operation_conflict");

  if (!ownerTelegram) return error(409, "owner_telegram_required");
  const draft = await readDraft(db, command.slug);
  if (!draft) return error(404, "draft_not_found");
  if (draft.revision !== command.expectedRevision)
    return error(409, "stale_draft");
  const invalidMedia = await checkStepAssets(db, bot, draft.content);
  if (invalidMedia) return invalidMedia;
  const check = await readiness(draft.content);
  if (!check.valid) return error(422, check.reason);
  await db.query(
    "INSERT INTO funnels.operation (id, action, request, bot, trial_author) VALUES ($1,'test',$2,$3,$4)",
    [operationId, request, bot, actor],
  );
  await registerContact(db, bot, ownerTelegram);
  const participant: Participation = {
    id: randomUUID(),
    bot,
    contact_id: ownerTelegram,
    version_id: null,
    operation_id: operationId,
    content: draft.content,
  };
  await db.query(
    `INSERT INTO funnels.participation (id, contact_id, operation_id, content, bot)
       VALUES ($1,$2,$3,$4,$5)`,
    [
      participant.id,
      ownerTelegram,
      operationId,
      JSON.stringify(draft.content),
      bot,
    ],
  );
  await enqueueMaterials(
    db,
    {
      bot,
      contact: ownerTelegram,
      operation: operationId,
      participation: participant.id,
    },
    draft.content,
  );
  return ok({ operationId });
}

export function applyFunnelCommand(
  topics: Topics,
  bot: string,
  command: Command,
  actor: string,
  ownerTelegram: string | undefined,
  deliveryRights: { send: boolean; trial: boolean },
): Promise<Result> {
  return transaction(async (db) => {
    switch (command.action) {
      case "list": {
        const drafts = (
          await db.query<{ slug: string; title: string; revision: number }>(
            "SELECT slug, revision, content->>'title' AS title FROM funnels.draft ORDER BY slug",
          )
        ).rows;
        const versions = (
          await db.query<{
            versionId: string;
            slug: string;
            revision: number;
            stopped: boolean;
          }>(
            `SELECT id AS "versionId", slug, revision, stopped_at IS NOT NULL AS stopped
           FROM funnels.version ORDER BY slug, revision DESC`,
          )
        ).rows;
        const sources = await sourceReport(db, bot, command.statistics);
        return ok({
          ...(command.statistics
            ? {
                materials: await materialStatistics(bot),
                broadcasts: await broadcastReport(db, bot),
              }
            : {}),
          drafts,
          versions,
          sources,
          publications: await publishedLessonSummaries(),
        });
      }
      case "history": {
        const revisions = (
          await db.query(
            "SELECT revision,content->>'title' AS title FROM funnels.draft_history WHERE slug=$1 ORDER BY revision DESC",
            [command.slug],
          )
        ).rows;
        return ok({ revisions });
      }
      case "preview": {
        const draft = await readDraft(db, command.slug, command.revision);
        return draft
          ? ok({
              revision: draft.revision,
              draft: draft.content,
              deliveryPreview: await previewDelivery(draft.content),
              ...(await readiness(draft.content)),
            })
          : error(404, "draft_not_found");
      }
      case "save": {
        const draft = await readDraft(db, command.slug);
        const current = draft?.revision ?? 0;
        if (current !== command.expectedRevision)
          return error(409, "stale_draft");
        const invalidMedia = await checkStepAssets(db, bot, command.draft);
        if (invalidMedia) return invalidMedia;
        const revision = current + 1;
        await db.query(
          `INSERT INTO funnels.draft (slug, revision, content) VALUES ($1,$2,$3)
           ON CONFLICT (slug) DO UPDATE SET revision = EXCLUDED.revision, content = EXCLUDED.content`,
          [command.slug, revision, JSON.stringify(command.draft)],
        );
        return ok({ revision, ...(await readiness(command.draft)) });
      }
      case "publish": {
        const draft = await readDraft(db, command.slug);
        if (!draft) return error(404, "draft_not_found");
        const existing = await db.query<{ id: string }>(
          "SELECT id FROM funnels.version WHERE slug = $1 AND revision = $2",
          [command.slug, command.expectedRevision],
        );
        if (existing.rows[0]) return ok({ versionId: existing.rows[0].id });
        if (draft.revision !== command.expectedRevision)
          return error(409, "stale_draft");
        const invalidMedia = await checkStepAssets(db, bot, draft.content);
        if (invalidMedia) return invalidMedia;
        const check = await readiness(draft.content);
        if (!check.valid) return error(422, check.reason);
        const versionId = randomUUID();
        await db.query(
          "INSERT INTO funnels.version (id, slug, revision, content) VALUES ($1,$2,$3,$4)",
          [
            versionId,
            command.slug,
            draft.revision,
            JSON.stringify(draft.content),
          ],
        );
        return ok({ versionId });
      }
      case "entry": {
        const existing = (
          await db.query<{ version_id: string }>(
            "SELECT version_id FROM funnels.source WHERE tag = $1",
            [command.source],
          )
        ).rows[0];
        const replacing = command.previousVersionId !== undefined;
        if (
          !replacing &&
          existing &&
          existing.version_id !== command.versionId.toLowerCase()
        )
          return error(409, "source_conflict");
        const version = (
          await db.query<Version>(
            "SELECT * FROM funnels.version WHERE id = $1",
            [command.versionId],
          )
        ).rows[0];
        if (!version) return error(404, "version_not_found");
        if (version.stopped_at) return error(409, "version_stopped");
        const check = await readiness(version.content);
        if (!check.valid) return error(409, check.reason);
        if (replacing) {
          // The entry can only advance to a new caption for the very same card.
          // An application grants no rights, so its whole card may change.
          const changed = await db.query(
            `UPDATE funnels.source s SET version_id = replacement.id
             FROM funnels.version prior, funnels.version replacement
             WHERE s.tag = $1 AND s.version_id = $2 AND prior.id = s.version_id
               AND replacement.id = $3 AND prior.slug = replacement.slug
               AND prior.revision < replacement.revision
               AND prior.stopped_at IS NULL AND replacement.stopped_at IS NULL
               AND prior.content->>'singleMessage' = 'true'
               -- The delivery journal reads the entry version at settlement.
               AND NOT EXISTS (
                 SELECT FROM funnels.event e JOIN funnels.delivery d
                   ON d.bot=e.bot AND d.entry_update_id=e.update_id
                 WHERE e.source_tag=s.tag AND d.state IN ('pending','sending')
               )
               AND ((prior.content->'material' ? 'app' AND replacement.content->'material' ? 'app')
                 OR (prior.content #- '{steps,0,text}' #- '{steps,0,format}')
                 = (replacement.content #- '{steps,0,text}' #- '{steps,0,format}'))`,
            [command.source, command.previousVersionId, command.versionId],
          );
          if (!changed.rowCount) return error(409, "source_conflict");
        } else if (!existing)
          await db.query(
            "INSERT INTO funnels.source (tag, version_id) VALUES ($1,$2)",
            [command.source, command.versionId],
          );
        return ok({ source: command.source, start: "f_" + command.source });
      }
      case "stop": {
        const stopped = await db.query(
          "UPDATE funnels.version SET stopped_at = COALESCE(stopped_at, clock_timestamp()) WHERE id = $1",
          [command.versionId],
        );
        if (!stopped.rowCount) return error(404, "version_not_found");
        await db.query(
          `UPDATE funnels.delivery d SET state = 'suppressed', settled_at = clock_timestamp()
           FROM funnels.participation p WHERE d.participation_id = p.id
             AND p.version_id = $1 AND d.state = 'pending' AND d.kind = 'step'`,
          [command.versionId],
        );
        return ok({ versionId: command.versionId, stopped: true });
      }
      case "broadcast":
        return error(409, "confirmation_required");
      case "test":
        return commandOperation(db, bot, command, actor, ownerTelegram);
      case "status": {
        const op = await db.query<{ action: string }>(
          "SELECT action FROM funnels.operation WHERE id = $1 AND bot = $2",
          [command.operationId, bot],
        );
        if (!op.rows[0]) return error(404, "operation_not_found");
        const { rows } = await db.query<{ state: string; count: number }>(
          "SELECT state, count(*)::int AS count FROM funnels.delivery WHERE operation_id = $1 GROUP BY state",
          [command.operationId],
        );
        return ok({
          operationId: command.operationId,
          action: op.rows[0].action,
          deliveries: Object.fromEntries(
            rows.map(({ state, count }) => [state, count]),
          ),
        });
      }
    }
    return messageCommand(
      topics,
      db,
      bot,
      actor,
      ownerTelegram,
      command,
      deliveryRights,
    );
  });
}

// The bot knows a file, a card and an application as materials by their fields.
// A lesson link is plain text, so its button to the channel is added here.
const isPlainMaterial = ({ kind, body }: ReservedDelivery) =>
  kind === "material" &&
  !body.app &&
  !body.materialUrl &&
  body.document === undefined;

const deliveryPayload = (
  job: ReservedDelivery,
  messages = true,
): FunnelDelivery => ({
  id: job.id,
  chat: job.channel_id ?? job.contact_id,
  ...job.body,
  ...(messages && isPlainMaterial(job) ? { buttons: [channelButton] } : {}),
  ...(job.offer_id && job.offer_source
    ? { offer: { id: job.offer_id, source: job.offer_source } }
    : {}),
});

export async function claimFunnelDelivery(
  bot: string,
  guarded: boolean,
  formatting: boolean,
  messages: boolean,
  materialCards: boolean,
  apps: boolean,
  waitlist: boolean,
): Promise<FunnelDelivery | null> {
  // Recovery may append activity. Commit it before any dispatch waits on a purchase.
  await transaction(async (db) => {
    const { rows } = await db.query<Delivery>(
      `WITH expired AS (
         SELECT id FROM funnels.delivery
         WHERE bot = $1 AND state = 'sending'
           AND claimed_at < clock_timestamp() - interval '2 minutes'
         FOR UPDATE SKIP LOCKED
       )
       UPDATE funnels.delivery d
       SET state = COALESCE(d.dispatch_outcome, 'unknown'), settled_at = clock_timestamp()
       FROM expired WHERE d.id = expired.id RETURNING d.*`,
      [bot],
    );
    for (const job of rows) {
      if (job.state === "delivered" || job.state === "suppressed")
        await enqueueFollowingStep(db, job);
    }
  });
  return transaction(async (db) => {
    if (guarded) await dueReminders(db, bot);
    const job = (
      await db.query<ReservedDelivery>(
        `UPDATE funnels.delivery SET state = 'sending', claimed_at = clock_timestamp()
         WHERE id = (SELECT id FROM funnels.delivery
           WHERE bot = $1 AND state = 'pending' AND due_at <= clock_timestamp()
             AND ($2::boolean OR kind = 'service' OR (kind='material' AND operation_id IS NULL))
             AND ($3::boolean OR NOT (body ?| ARRAY['format','previewOffer']))
             AND ($5::boolean OR NOT (body ? 'materialUrl'))
             AND ($6::boolean OR NOT (body ? 'app'))
             AND ($7::boolean OR NOT (body ? 'waitlist'))
             AND ($4::boolean OR (NOT (body ?| ARRAY['media','buttons','channel']) AND (kind<>'material' OR operation_id IS NULL)))
           ORDER BY due_at, id LIMIT 1)
         RETURNING *, (SELECT p.source_tag FROM funnels.participation p WHERE p.id=funnels.delivery.participation_id) AS offer_source`,
        [bot, guarded, formatting, messages, materialCards, apps, waitlist],
      )
    ).rows[0];
    return job ? deliveryPayload(job, messages) : null;
  });
}

export async function dispatchFunnelDelivery(
  topics: Topics,
  bot: string,
  id: string,
  purchased: Purchased,
  publicationCourses: PublicationCourses,
  send: (job: FunnelDelivery) => Promise<{ outcome: Promise<FunnelOutcome> }>,
) {
  const reserved = (
    await pool.query<ReservedDelivery>(
      `SELECT d.*, p.source_tag AS offer_source FROM funnels.delivery d
       LEFT JOIN funnels.participation p ON p.id=d.participation_id
       WHERE d.bot = $1 AND d.id = $2 AND d.state = 'sending'`,
      [bot, id],
    )
  ).rows[0];
  if (!reserved) return "stale";
  const offer = reserved.offer_id;
  if (
    reserved.kind === "service" ||
    (reserved.kind === "material" && !reserved.operation_id)
  )
    return "send";
  // Commit the dispatch marker before transport. An uncertain request is never retried.
  const started = await pool.query(
    `UPDATE funnels.delivery SET dispatch_started = true, claimed_at = clock_timestamp()
     WHERE bot = $1 AND id = $2 AND state = 'sending' AND NOT dispatch_started`,
    [bot, id],
  );
  if (!started.rowCount) return "stale";
  const dispatch = await transaction(async (db) => {
    const current = await db.query(
      "SELECT id FROM funnels.delivery WHERE id = $1 AND state = 'sending' FOR UPDATE",
      [id],
    );
    if (!current.rowCount) return null;
    const suppress =
      offer !== null &&
      (await purchased(
        (statement, parameters) => db.query(statement, parameters),
        reserved.contact_id,
        offer,
      ));
    const active =
      !suppress &&
      (reserved.kind === "broadcast"
        ? ((await activeMessage(
            topics,
            db,
            bot,
            reserved.operation_id,
            reserved.contact_id,
            reserved.channel_id,
          )) ??
          (
            await db.query(
              `SELECT 1 FROM funnels.contact WHERE bot=$1 AND id=$2 AND ${reachable} FOR SHARE`,
              [bot, reserved.contact_id],
            )
          ).rowCount)
        : reserved.participation_id &&
          (await activeParticipation(db, reserved.participation_id, true)));
    // Transport replies with a start acknowledgement before waiting for Telegram.
    const body =
      active && reserved.event_id && reserved.event_notice
        ? await liveAtDispatch(
            db,
            bot,
            reserved.contact_id,
            reserved.recipient_account,
            reserved.event_id,
            reserved.event_notice,
          )
        : active && reserved.announcement_id
          ? await newsAtDispatch(
              db,
              bot,
              reserved.contact_id,
              reserved.recipient_account,
              reserved.announcement_id,
              publicationCourses,
              reserved.body,
            )
          : reserved.body;
    if (body === "busy" || body instanceof Date) {
      await db.query(
        "UPDATE funnels.delivery SET state='pending', dispatch_started=false, claimed_at=NULL, due_at=COALESCE($2::timestamptz,clock_timestamp()+interval '1 second') WHERE id=$1",
        [id, body instanceof Date ? body : null],
      );
      return null;
    }
    if (!active || !body) {
      await db.query(
        "UPDATE funnels.delivery SET dispatch_outcome='suppressed' WHERE id=$1",
        [id],
      );
      return { outcome: Promise.resolve("suppressed" as const) };
    }
    // The eligibility locks may have consumed the previous wait window.
    await db.query(
      "UPDATE funnels.delivery SET claimed_at = clock_timestamp() WHERE id = $1",
      [id],
    );
    return send(deliveryPayload({ ...reserved, body }));
  }, false);
  if (!dispatch) return "stale";
  const outcome = await dispatch.outcome;
  await pool.query(
    "UPDATE funnels.delivery SET dispatch_outcome = $2 WHERE id = $1 AND state = 'sending'",
    [id, outcome],
  );
  await settleFunnelDelivery(bot, id);
  return outcome;
}

export function settleFunnelDelivery(
  bot: string,
  id: string,
  outcome?: FunnelOutcome,
) {
  return transaction(async (db) => {
    const job = (
      await db.query<Delivery>(
        `UPDATE funnels.delivery SET state = COALESCE(dispatch_outcome, $2::text), settled_at = clock_timestamp()
         WHERE id = $1 AND state = 'sending' AND bot = $3
           AND CASE WHEN kind IN ('step','broadcast') OR (kind='material' AND operation_id IS NOT NULL)
                    THEN dispatch_outcome IS NOT NULL ELSE $2::text IS NOT NULL END
         RETURNING *`,
        [id, outcome, bot],
      )
    ).rows[0];
    if (job?.state === "delivered" && job.kind === "material") {
      await confirmPublication(db, job.id);
      if (!job.participation_id && job.entry_update_id)
        await introduce(db, bot, job.contact_id, job.entry_update_id);
    }
    if (job && (job.state === "delivered" || job.state === "suppressed"))
      await enqueueFollowingStep(db, job);
  });
}

async function enqueueFollowingStep(db: Db, job: Delivery) {
  if (!job.participation_id) return;
  const participant = await activeParticipation(db, job.participation_id);
  if (!participant || participant.content.singleMessage) return;
  if (job.kind === "material") {
    const count = publications(participant.content.material).length;
    if (count > 1) {
      const delivered = await db.query(
        `SELECT 1 FROM funnels.delivery WHERE participation_id=$1 AND kind='material'
         AND entry_update_id IS NOT DISTINCT FROM $2 AND state='delivered'`,
        [participant.id, job.entry_update_id],
      );
      if (delivered.rowCount !== count) return;
    }
    return enqueueStep(
      db,
      participant,
      participant.content.first,
      job.entry_update_id,
    );
  }
  const step = participant.content.steps.find(({ id }) => id === job.step_id);
  if (step?.branch) {
    const yes = await matchesBranch(
      db,
      participant.bot,
      participant.contact_id,
      step.branch,
    );
    await enqueueStep(
      db,
      participant,
      yes ? step.branch.yes : step.branch.no,
      job.entry_update_id,
    );
  } else if (step?.next)
    await enqueueStep(db, participant, step.next, job.entry_update_id);
}

export async function readDeliveredFiles(
  ids: string[],
  includeContent: boolean,
) {
  const result = await pool.query<{
    delivery: string;
    id: string;
    title: string;
    content: string | null;
  }>(
    `SELECT id AS delivery,body->>'text' AS title,
    encode(sha256(convert_to(body->>'text','UTF8') || decode('00','hex') || convert_to(body->>'document','UTF8')),'hex') AS id,
    CASE WHEN $2 THEN body->>'document' END AS content
    FROM funnels.delivery WHERE id=ANY($1::uuid[]) AND kind='material' AND body ? 'document' AND state='delivered'`,
    [ids, includeContent],
  );
  return result.rows;
}

export async function renewableSources(tags: string[]) {
  const result = await pool.query<{ tag: string }>(
    `SELECT s.tag FROM funnels.source s JOIN funnels.version v ON v.id=s.version_id WHERE s.tag=ANY($1::text[]) AND v.stopped_at IS NULL`,
    [tags],
  );
  return new Set(result.rows.map((row) => row.tag));
}
