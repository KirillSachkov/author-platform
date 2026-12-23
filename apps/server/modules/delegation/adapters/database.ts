import type { TransactionQuery } from "../../../../../packages/runtime/transaction-query.js";
import { Pool } from "pg";
import { guarded, poolSettings } from "../../../../../packages/runtime/pool.js";

const database = guarded(
  new Pool({ ...poolSettings(2), connectionTimeoutMillis: 3000 }),
);

export async function readFingerprint(accountId: string) {
  const result = await database.query<{ fingerprint: string }>(
    "SELECT fingerprint FROM delegation_connections WHERE account_id = $1",
    [accountId],
  );
  return result.rows[0]?.fingerprint;
}

export async function readConnection(fingerprint: string) {
  const result = await database.query<{
    account_id: string;
    connection_id: string;
  }>(
    "SELECT account_id,connection_id FROM delegation_connections WHERE fingerprint = $1",
    [fingerprint],
  );
  return result.rows[0];
}

export async function connectionActive(account: string, connectionId: string) {
  const result = await database.query(
    "SELECT 1 FROM delegation_connections WHERE account_id=$1 AND connection_id=$2",
    [account, connectionId],
  );
  return result.rowCount === 1;
}

export async function connect(accountId: string, fingerprint: string) {
  await database.query(
    "INSERT INTO delegation_connections (account_id, fingerprint) VALUES ($1,$2) ON CONFLICT DO NOTHING",
    [accountId, fingerprint],
  );
  return (await readFingerprint(accountId)) === fingerprint;
}

export async function revoke(accountId: string) {
  await database.query(
    "DELETE FROM delegation_connections WHERE account_id = $1",
    [accountId],
  );
}

import type { Installation } from "../../../../../packages/contracts/author-connections.js";
import type { Permission } from "../../../../../packages/contracts/author-permissions.js";

type Service = Installation | { installation: string; environment: "local" };
export async function registerProfile(
  query: TransactionQuery,
  account: string,
  endpoint: Installation,
  fingerprint: string,
  rights: Permission[],
) {
  const row = await query(
    `WITH inserted AS (
    INSERT INTO public.delegation_profiles(account_id,installation,environment,fingerprint,permissions)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING connection_id)
    INSERT INTO public.delegation_history(account_id,connection_id,installation,environment,tool,action,status)
    SELECT $1,connection_id,$2::uuid::text,$3,'settings','register',200 FROM inserted RETURNING connection_id`,
    [account, endpoint.installation, endpoint.environment, fingerprint, rights],
  );
  return row.rows.length === 1;
}
export async function revokeProfile(
  account: string,
  endpoint: Installation,
  connectionId: string,
) {
  const result = await database.query(
    `WITH revoked AS (
     UPDATE delegation_profiles SET revoked_at=clock_timestamp()
     WHERE account_id=$1 AND installation=$2 AND environment=$3 AND connection_id=$4 AND revoked_at IS NULL
     RETURNING connection_id)
     INSERT INTO delegation_history(account_id,connection_id,installation,environment,tool,action,status)
     SELECT $1,connection_id,$2::uuid::text,$3,'settings','revoke',200 FROM revoked`,
    [account, endpoint.installation, endpoint.environment, connectionId],
  );
  return result.rowCount === 1;
}
// A stranger in the cabinet could have left an agent connection behind.
export async function revokeProfilesSince(
  query: TransactionQuery,
  account: string,
  since: Date,
) {
  // The caller's transaction may look for tables in its own schema first.
  await query(
    `WITH revoked AS (
     UPDATE public.delegation_profiles SET revoked_at=clock_timestamp()
     WHERE account_id=$1 AND created_at>=$2 AND revoked_at IS NULL
     RETURNING connection_id,installation,environment)
     INSERT INTO public.delegation_history(account_id,connection_id,installation,environment,tool,action,status)
     SELECT $1,connection_id,installation::text,environment,'settings','revoke',200 FROM revoked`,
    [account, since],
  );
}
export async function profileByFingerprint(
  endpoint: Installation,
  fingerprint: string,
) {
  return (
    await database.query<{
      account_id: string;
      connection_id: string;
      permissions: unknown;
    }>(
      "SELECT account_id,connection_id,permissions FROM delegation_profiles WHERE fingerprint=$1 AND installation=$2 AND environment=$3 AND revoked_at IS NULL",
      [fingerprint, endpoint.installation, endpoint.environment],
    )
  ).rows[0];
}
export async function profilesFor(account: string, endpoint: Installation) {
  const records = await database.query<{
    connectionId: string;
    grants: Permission[];
    created: Date;
  }>(
    `SELECT connection_id AS "connectionId", permissions AS grants, created_at AS created
    FROM delegation_profiles WHERE account_id=$1 AND installation=$2 AND environment=$3
    AND revoked_at IS NULL ORDER BY created_at DESC`,
    [account, endpoint.installation, endpoint.environment],
  );
  return records.rows.map((row) => ({
    ...row,
    created: row.created.toISOString(),
  }));
}
export async function historyFor(account: string, service: Service) {
  const records = await database.query<{
    connectionId: string;
    date: Date;
    tool: string;
    action: string;
    status: number;
  }>(
    `SELECT connection_id AS "connectionId",recorded_at AS date,tool,action,status FROM delegation_history
  WHERE account_id=$1 AND installation=$2 AND environment=$3 ORDER BY recorded_at DESC,id LIMIT 100`,
    [account, service.installation, service.environment],
  );
  return records.rows.map((row) => ({
    ...row,
    date: row.date.toISOString(),
    environment: service.environment,
  }));
}
export async function startCall(
  account: string,
  connectionId: string,
  service: Service,
  tool: string,
  action: string,
) {
  const row = await database.query<{ id: string }>(
    `INSERT INTO delegation_history(account_id,connection_id,installation,environment,tool,action,status)
    VALUES ($1,$2,$3,$4,$5,$6,102) RETURNING id`,
    [
      account,
      connectionId,
      service.installation,
      service.environment,
      tool,
      action,
    ],
  );
  return row.rows[0]!.id;
}
export async function finishCall(id: string, status: number) {
  await database.query("UPDATE delegation_history SET status=$2 WHERE id=$1", [
    id,
    status,
  ]);
}
export async function disconnectLocal(accountId: string, connectionId: string) {
  const result = await database.query(
    "DELETE FROM delegation_connections WHERE account_id=$1 AND connection_id=$2",
    [accountId, connectionId],
  );
  return result.rowCount === 1;
}
