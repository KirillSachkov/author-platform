import { Pool, type PoolClient } from "pg";
const db = new Pool({ allowExitOnIdle: true });
export async function activeCourses(account: string) {
  return (
    await db.query<{ course_id: string }>(
      "SELECT course_id FROM access_course_grants WHERE account_id=$1 AND (expires_at IS NULL OR expires_at>now()) UNION SELECT target_id FROM access_purchase_rights WHERE account_id=$1 AND kind='course' AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>now())",
      [account],
    )
  ).rows.map((r) => r.course_id);
}

export async function setPurchaseRevocation(
  client: Pick<PoolClient, "query">,
  purchase: string,
  revoked: boolean,
) {
  await client.query(
    "UPDATE access_purchase_rights SET revoked_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE purchase_id=$1",
    [purchase, revoked],
  );
}

export async function grantPurchase(
  purchase: string,
  account: string,
  paidAt: string,
  parts: import("../../../../../packages/contracts/commerce.js").Part[],
  client: Pick<PoolClient, "query">,
) {
  await client.query(
    `INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id,expires_at)
  SELECT $1,$2,kind,id, $3::timestamptz + days * interval '24 hours'
  FROM jsonb_to_recordset($4) AS p(kind text,id uuid,days integer)
  ON CONFLICT DO NOTHING`,
    [purchase, account, paidAt, JSON.stringify(parts)],
  );
}
