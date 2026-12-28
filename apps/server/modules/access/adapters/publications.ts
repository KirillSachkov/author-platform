import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";
import { Pool, type PoolClient } from "pg";
const pool = guarded(new Pool(poolSettings(3)));
type Transaction = Pick<PoolClient, "query">;
export async function preparePublication(
  db: Transaction,
  id: string,
  bot: string,
  recipient: string,
  source: string,
  material: {
    publicationId: string;
    days?: number | undefined;
    renewable?: boolean | undefined;
  },
) {
  const result = await db.query<{ token: string }>(
    `INSERT INTO access_publication_deliveries(id,bot,recipient,source,material_id,days,renewable,existing_grant)
    SELECT $1,$2,$3,$4,$5,$6,$7,(
      SELECT id FROM access_publication_deliveries WHERE bot=$2 AND recipient=$3 AND source=$4 AND material_id=$5
      AND received_at IS NOT NULL AND (expires_at IS NULL OR expires_at>now()) ORDER BY received_at DESC LIMIT 1)
    WHERE NOT EXISTS (
      SELECT 1 FROM access_publication_deliveries WHERE bot=$2 AND recipient=$3 AND source=$4 AND material_id=$5
      AND received_at IS NOT NULL AND NOT renewable AND expires_at<=now())
    RETURNING token`,
    [
      id,
      bot,
      recipient,
      source,
      material.publicationId,
      material.days ?? null,
      material.renewable ?? false,
    ],
  );
  return result.rows[0]?.token;
}
export async function confirmPublication(db: Transaction, id: string) {
  // The funnel queue lock serializes acknowledgements and intentional re-entry.
  await db.query(
    `WITH previous AS (
    SELECT grant_row.id,grant_row.expires_at,grant_row.renewable FROM access_publication_deliveries delivery
    JOIN access_publication_deliveries grant_row USING(bot,recipient,source,material_id)
    WHERE delivery.id=$1 AND grant_row.received_at IS NOT NULL ORDER BY grant_row.received_at DESC LIMIT 1
  ), basis AS (
    SELECT coalesce(delivery.existing_grant,previous.id) AS id FROM access_publication_deliveries delivery
    LEFT JOIN previous ON previous.expires_at IS NULL OR previous.expires_at>now()
    WHERE delivery.id=$1 AND coalesce(delivery.existing_grant,previous.id) IS NOT NULL
  ) UPDATE access_publication_deliveries SET grant_id=coalesce((SELECT id FROM basis),id),
    received_at=CASE WHEN NOT EXISTS (SELECT FROM basis) THEN now() END,
    expires_at=CASE WHEN NOT EXISTS (SELECT FROM basis) THEN now()+days*interval '24 hours' END
    WHERE id=$1 AND grant_id IS NULL AND (existing_grant IS NOT NULL OR NOT EXISTS (SELECT FROM previous WHERE NOT renewable AND expires_at<=now()))`,
    [id],
  );
}
export async function publicationFromToken(token: string) {
  return (
    await pool.query<{ material_id: string }>(
      `SELECT g.material_id FROM access_publication_deliveries d
    JOIN access_publication_deliveries g ON g.id=d.grant_id WHERE d.token=$1 AND (g.expires_at IS NULL OR g.expires_at>now())`,
      [token],
    )
  ).rows[0]?.material_id;
}
export async function receivedPublications(
  receipts: string[],
  account: string,
) {
  return (
    await pool.query<{
      basis: string;
      bundled: boolean;
      direct: boolean;
      material_id: string;
      source: string;
      renewable: boolean;
      received_at: Date;
      expires_at: Date | null;
      active: boolean;
    }>(
      `SELECT id AS basis,false AS bundled,false AS direct,material_id,source,renewable,received_at,expires_at,(expires_at IS NULL OR expires_at>now()) AS active
  FROM access_publication_deliveries WHERE id=ANY($1::uuid[]) AND received_at IS NOT NULL
  UNION ALL SELECT material_id,false,true,material_id,'Личная выдача' AS source,false AS renewable,received_at,expires_at,(expires_at IS NULL OR expires_at>now()) AS active FROM access_material_grants WHERE account_id=$2
  UNION ALL SELECT purchase_id,true,true,target_id,'Личная выдача',false,starts_at,expires_at,
     revoked_at IS NULL AND (expires_at IS NULL OR expires_at>access_term_now())
     FROM access_purchase_rights WHERE account_id=$2 AND kind='material' AND starts_at<=access_term_now()
     ORDER BY received_at DESC,material_id`,
      [receipts, account],
    )
  ).rows;
}

export async function activePublicationContacts(
  query: import("../../../../../packages/runtime/transaction-query.js").TransactionQuery,
  bot: string,
  materialId: string,
  chat: string | null = null,
) {
  return (
    await query<{ recipient: string; token: string }>(
      `SELECT DISTINCT ON (recipient) recipient,token FROM access_publication_deliveries
     WHERE bot=$1 AND material_id=$2 AND ($3::text IS NULL OR recipient=$3)
       AND grant_id=id AND received_at IS NOT NULL AND (expires_at IS NULL OR expires_at>statement_timestamp())
     ORDER BY recipient,expires_at DESC NULLS FIRST,received_at DESC,id`,
      [bot, materialId, chat],
    )
  ).rows;
}
export async function openedPublication(token: string, material: string) {
  await pool.query(
    `UPDATE access_publication_deliveries d SET opened_at=clock_timestamp()
 FROM access_publication_deliveries g WHERE d.grant_id=g.id AND d.token=$1 AND g.material_id=$2
 AND (g.expires_at IS NULL OR g.expires_at>now()) AND d.opened_at IS NULL`,
    [token, material],
  );
}
export async function issuedPublications(
  bot: string,
  source?: string,
  material?: string,
) {
  return (
    await pool.query<{ recipient: string; material_id: string }>(
      `SELECT DISTINCT recipient,material_id FROM access_publication_deliveries WHERE bot=$1 AND grant_id IS NOT NULL AND ($2::text IS NULL OR source=$2) AND ($3::uuid IS NULL OR material_id=$3)`,
      [bot, source, material],
    )
  ).rows;
}
export async function openedLinks(bot: string) {
  const rows = await pool.query<{ source: string; count: number }>(
    "SELECT source,count(*)::int AS count FROM access_publication_deliveries WHERE bot=$1 AND opened_at IS NOT NULL GROUP BY source",
    [bot],
  );
  return new Map(rows.rows.map((r) => [r.source, r.count]));
}

export async function materialStatistics(bot: string) {
  return (
    await pool.query<{
      id: string;
      people: number;
      engaged: number;
      links: number;
      opened: number;
    }>(
      `SELECT material_id AS id,count(distinct recipient)::int AS people,
  count(distinct recipient) FILTER(WHERE opened_at IS NOT NULL)::int AS engaged,
  count(*)::int AS links,count(opened_at)::int AS opened
  FROM access_publication_deliveries WHERE bot=$1 AND grant_id IS NOT NULL
  GROUP BY material_id ORDER BY count(distinct recipient) DESC,material_id`,
      [bot],
    )
  ).rows;
}

/** Who opened a material of the bot by the personal link, and when for the first time. */
export async function publicationReaders(bot: string) {
  return (
    await pool.query<{ id: string; source: string; first: Date }>(
      `SELECT recipient AS id,source,min(opened_at) AS first FROM access_publication_deliveries
       WHERE bot=$1 AND opened_at IS NOT NULL GROUP BY 1,2`,
      [bot],
    )
  ).rows;
}
