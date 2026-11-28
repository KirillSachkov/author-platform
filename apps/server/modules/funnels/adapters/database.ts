import { Pool, type PoolClient } from "pg";
import { randomUUID } from "node:crypto";
import type {
  FunnelCommand,
  FunnelDraft,
  FunnelEvent,
  FunnelDelivery,
} from "../../../../../packages/contracts/funnels.js";
import { validateGraph } from "../graph.js";

const pool = new Pool({ allowExitOnIdle: true });
type Db = PoolClient;
type Command = FunnelCommand;
type DraftRow = { slug: string; revision: number; content: FunnelDraft };
type Participation = {
  id: string;
  contact_id: string;
  version_id: string | null;
  operation_id: string | null;
  content: FunnelDraft;
};
type Version = DraftRow & { id: string; stopped_at: Date | null };
type Delivery = {
  id: string;
  contact_id: string;
  participation_id: string | null;
  step_id: string | null;
  kind: "material" | "step" | "service" | "broadcast";
  body: Omit<FunnelDelivery, "id" | "chat">;
};
type Result = { status: number; view: Record<string, unknown> };

const ok = (view: Result["view"]): Result => ({ status: 200, view });
const error = (status: number, error: string): Result => ({
  status,
  view: { error },
});

async function transaction<T>(run: (db: Db) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Preference, stop and first dispatch claim are ordered across processes.
    await db.query("SELECT pg_advisory_xact_lock(350017)");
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

async function readDraft(db: Db, slug: string) {
  return (
    await db.query<DraftRow>("SELECT * FROM funnels.draft WHERE slug = $1", [
      slug,
    ])
  ).rows[0];
}

async function enqueue(
  db: Db,
  job: {
    contact: string;
    kind: "material" | "step" | "service" | "broadcast";
    body: Delivery["body"];
    delay?: number;
    participation?: string;
    operation?: string | null;
    step?: string;
  },
) {
  await db.query(
    `INSERT INTO funnels.delivery
       (id, contact_id, participation_id, operation_id, step_id, kind, body, due_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp() + $8::integer * interval '1 second')
     ON CONFLICT (participation_id, step_id) DO NOTHING`,
    [
      randomUUID(),
      job.contact,
      job.participation,
      job.operation,
      job.step,
      job.kind,
      JSON.stringify(job.body),
      job.delay ?? 0,
    ],
  );
}

async function enqueueStep(
  db: Db,
  participation: Participation,
  stepId: string,
) {
  const step = participation.content.steps.find(({ id }) => id === stepId);
  if (!step) throw new Error("Published chain has no such step");
  await enqueue(db, {
    contact: participation.contact_id,
    kind: "step",
    participation: participation.id,
    operation: participation.operation_id,
    step: stepId,
    delay: participation.operation_id ? 0 : step.delaySeconds,
    body: {
      text: step.text,
      choices: step.choices?.map(({ label }) => label),
    },
  });
}

async function registerContact(db: Db, id: string) {
  await db.query(
    "INSERT INTO funnels.contact(id) VALUES ($1) ON CONFLICT DO NOTHING",
    [id],
  );
}

function snapshotMaterial({ title, content }: FunnelDraft["material"]) {
  return { text: title, document: content };
}

async function preferences(db: Db, id: string) {
  return (
    await db.query<{ unsubscribed_at: Date | null }>(
      "SELECT unsubscribed_at FROM funnels.contact WHERE id = $1",
      [id],
    )
  ).rows[0];
}

async function receiveEntry(
  db: Db,
  source: string,
  telegramId: string,
  version: Version,
) {
  let participation: string | undefined;
  if (
    !version.stopped_at &&
    !(await preferences(db, telegramId))?.unsubscribed_at
  ) {
    await db.query(
      `INSERT INTO funnels.participation (id, contact_id, source_tag, version_id, content)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (contact_id, version_id) DO NOTHING`,
      [
        randomUUID(),
        telegramId,
        source,
        version.id,
        JSON.stringify(version.content),
      ],
    );
    participation = (
      await db.query<{ id: string }>(
        "SELECT id FROM funnels.participation WHERE contact_id = $1 AND version_id = $2",
        [telegramId, version.id],
      )
    ).rows[0]?.id;
  }
  await enqueue(db, {
    contact: telegramId,
    kind: "material",
    body: snapshotMaterial(version.content.material),
    ...(participation ? { participation } : {}),
  });
}

async function choose(
  db: Db,
  event: Extract<FunnelEvent, { action: "choose" }>,
) {
  const pending = (
    await db.query<Participation & { step_id: string }>(
      `SELECT p.*, d.step_id FROM funnels.participation p
     JOIN funnels.delivery d ON d.participation_id = p.id
     JOIN funnels.contact c ON c.id = p.contact_id
     LEFT JOIN funnels.version v ON v.id = p.version_id
     WHERE d.id = $1 AND p.contact_id = $2 AND v.stopped_at IS NULL
       AND (p.awaiting_choice = d.id OR d.state = 'sending')
       AND (p.operation_id IS NOT NULL OR c.unsubscribed_at IS NULL)`,
      [event.deliveryId, event.telegramId],
    )
  ).rows[0];
  const next = pending?.content.steps.find(({ id }) => id === pending.step_id)
    ?.choices?.[event.choice]?.next;
  if (!pending || !next) return;
  await db.query(
    "UPDATE funnels.delivery SET state = 'delivered', settled_at = clock_timestamp() WHERE id = $1 AND state = 'sending'",
    [event.deliveryId],
  );
  await db.query(
    "UPDATE funnels.participation SET awaiting_choice = NULL WHERE id = $1",
    [pending.id],
  );
  await enqueueStep(db, pending, next);
}

export function receiveFunnelEvent(event: FunnelEvent) {
  return transaction(async (db) => {
    const version =
      event.action === "entry"
        ? (
            await db.query<Version>(
              `SELECT v.* FROM funnels.source s JOIN funnels.version v ON v.id = s.version_id WHERE s.tag = $1`,
              [event.source],
            )
          ).rows[0]
        : undefined;
    await registerContact(db, event.telegramId);
    const recorded = await db.query(
      `INSERT INTO funnels.event(update_id, contact_id, action, source_tag)
       VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [
        event.updateId,
        event.telegramId,
        event.action,
        version && event.action === "entry" ? event.source : null,
      ],
    );
    if (!recorded.rowCount) return;
    switch (event.action) {
      case "entry":
        if (version)
          await receiveEntry(db, event.source, event.telegramId, version);
        else
          await enqueue(db, {
            contact: event.telegramId,
            kind: "service",
            body: { text: "Ссылка на материал недоступна." },
          });
        return;
      case "unsubscribe":
        await db.query(
          "UPDATE funnels.contact SET unsubscribed_at = clock_timestamp() WHERE id = $1",
          [event.telegramId],
        );
        await db.query(
          `UPDATE funnels.delivery SET state = 'suppressed', settled_at = clock_timestamp()
           WHERE contact_id = $1 AND state = 'pending' AND kind IN ('step','broadcast')
             AND NOT EXISTS (SELECT 1 FROM funnels.operation o WHERE o.id = operation_id AND o.action = 'test')`,
          [event.telegramId],
        );
        await enqueue(db, {
          contact: event.telegramId,
          kind: "service",
          body: { text: "Рассылка отключена." },
        });
        return;
      case "choose":
        return choose(db, event);
    }
  });
}

async function commandOperation(
  db: Db,
  command: Extract<Command, { action: "test" | "broadcast" }>,
  ownerTelegram: string | undefined,
) {
  const { operationId } = command;
  const recipients =
    command.action === "broadcast"
      ? [...new Set(command.recipients)].sort()
      : [];
  const request = JSON.stringify(
    command.action === "broadcast" ? { ...command, recipients } : command,
  );
  const existing = (
    await db.query<{ same: boolean }>(
      "SELECT request = $2::jsonb AS same FROM funnels.operation WHERE id = $1",
      [operationId, request],
    )
  ).rows[0];
  if (existing)
    return existing.same
      ? ok({ operationId })
      : error(409, "operation_conflict");

  if (command.action === "test") {
    if (!ownerTelegram) return error(409, "owner_telegram_required");
    const draft = await readDraft(db, command.slug);
    if (!draft) return error(404, "draft_not_found");
    if (draft.revision !== command.expectedRevision)
      return error(409, "stale_draft");
    if (!validateGraph(draft.content)) return error(422, "invalid_graph");
    await db.query(
      "INSERT INTO funnels.operation (id, action, request) VALUES ($1,'test',$2)",
      [operationId, request],
    );
    await registerContact(db, ownerTelegram);
    const participant: Participation = {
      id: randomUUID(),
      contact_id: ownerTelegram,
      version_id: null,
      operation_id: operationId,
      content: draft.content,
    };
    await db.query(
      `INSERT INTO funnels.participation (id, contact_id, operation_id, content)
       VALUES ($1,$2,$3,$4)`,
      [
        participant.id,
        ownerTelegram,
        operationId,
        JSON.stringify(draft.content),
      ],
    );
    await enqueue(db, {
      contact: ownerTelegram,
      kind: "material",
      operation: operationId,
      participation: participant.id,
      body: snapshotMaterial(draft.content.material),
    });
  } else {
    await db.query(
      "INSERT INTO funnels.operation (id, action, request) VALUES ($1,'broadcast',$2)",
      [operationId, request],
    );
    await db.query(
      `INSERT INTO funnels.delivery (id, contact_id, operation_id, kind, body, due_at)
       SELECT gen_random_uuid(), id, $1, 'broadcast', $2, clock_timestamp()
       FROM funnels.contact WHERE id = ANY($3::text[]) AND unsubscribed_at IS NULL`,
      [operationId, JSON.stringify({ text: command.text }), recipients],
    );
  }
  return ok({ operationId });
}

export function applyFunnelCommand(
  command: Command,
  ownerTelegram?: string,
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
        const sources = (
          await db.query<{ source: string; versionId: string }>(
            'SELECT tag AS source, version_id AS "versionId" FROM funnels.source ORDER BY tag',
          )
        ).rows;
        return ok({ drafts, versions, sources });
      }
      case "preview": {
        const draft = await readDraft(db, command.slug);
        return draft
          ? ok({
              revision: draft.revision,
              draft: draft.content,
              valid: validateGraph(draft.content),
            })
          : error(404, "draft_not_found");
      }
      case "save": {
        const draft = await readDraft(db, command.slug);
        const current = draft?.revision ?? 0;
        if (current !== command.expectedRevision)
          return error(409, "stale_draft");
        const revision = current + 1;
        await db.query(
          `INSERT INTO funnels.draft (slug, revision, content) VALUES ($1,$2,$3)
           ON CONFLICT (slug) DO UPDATE SET revision = EXCLUDED.revision, content = EXCLUDED.content`,
          [command.slug, revision, JSON.stringify(command.draft)],
        );
        return ok({ revision, valid: validateGraph(command.draft) });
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
        if (!validateGraph(draft.content)) return error(422, "invalid_graph");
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
        if (existing && existing.version_id !== command.versionId)
          return error(409, "source_conflict");
        if (!existing) {
          const version = (
            await db.query<Version>(
              "SELECT * FROM funnels.version WHERE id = $1",
              [command.versionId],
            )
          ).rows[0];
          if (!version) return error(404, "version_not_found");
          if (version.stopped_at) return error(409, "version_stopped");
          await db.query(
            "INSERT INTO funnels.source (tag, version_id) VALUES ($1,$2)",
            [command.source, command.versionId],
          );
        }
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
      case "test":
      case "broadcast":
        return commandOperation(db, command, ownerTelegram);
      case "status": {
        const op = await db.query<{ action: string }>(
          "SELECT action FROM funnels.operation WHERE id = $1",
          [command.operationId],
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
  });
}

export function claimFunnelDelivery(): Promise<FunnelDelivery | null> {
  return transaction(async (db) => {
    await db.query(
      `UPDATE funnels.delivery SET state = 'unknown', settled_at = clock_timestamp()
       WHERE state = 'sending' AND claimed_at < clock_timestamp() - interval '2 minutes'`,
    );
    const job = (
      await db.query<Delivery>(
        `UPDATE funnels.delivery SET state = 'sending', claimed_at = clock_timestamp()
       WHERE id = (SELECT id FROM funnels.delivery
         WHERE state = 'pending' AND due_at <= clock_timestamp()
         ORDER BY due_at, id LIMIT 1) RETURNING *`,
      )
    ).rows[0];
    return job ? { id: job.id, chat: job.contact_id, ...job.body } : null;
  });
}

export function settleFunnelDelivery(
  id: string,
  outcome: "delivered" | "rejected" | "unknown",
) {
  return transaction(async (db) => {
    const job = (
      await db.query<Delivery>(
        `UPDATE funnels.delivery SET state = $2, settled_at = clock_timestamp()
       WHERE id = $1 AND state = 'sending' RETURNING *`,
        [id, outcome],
      )
    ).rows[0];
    if (!job?.participation_id || outcome !== "delivered") return;
    const participant = (
      await db.query<Participation>(
        `SELECT p.* FROM funnels.participation p
       JOIN funnels.contact c ON c.id = p.contact_id
       LEFT JOIN funnels.version v ON v.id = p.version_id
       WHERE p.id = $1 AND v.stopped_at IS NULL
         AND (p.operation_id IS NOT NULL OR c.unsubscribed_at IS NULL)`,
        [job.participation_id],
      )
    ).rows[0];
    if (!participant) return;
    if (job.kind === "material")
      return enqueueStep(db, participant, participant.content.first);
    const step = participant.content.steps.find(({ id }) => id === job.step_id);
    if (step?.next) await enqueueStep(db, participant, step.next);
    if (step?.choices)
      await db.query(
        "UPDATE funnels.participation SET awaiting_choice = $2 WHERE id = $1",
        [participant.id, id],
      );
  });
}
