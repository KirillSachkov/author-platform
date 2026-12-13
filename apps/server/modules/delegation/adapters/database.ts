import { Pool } from "pg";

const database = new Pool({
  connectionTimeoutMillis: 3000,
  allowExitOnIdle: true,
});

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
