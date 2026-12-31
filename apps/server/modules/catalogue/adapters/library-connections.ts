import { createHash, randomBytes, randomInt } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  MemberManagement,
  MemberRead,
} from "../../../../../packages/contracts/club-library.js";
import { clubRights, lockClubRead } from "../../access/index.js";
import { catalogueTransaction } from "./database.js";
import { readMemberEdition } from "./library-member.js";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const random = () => randomBytes(32).toString("base64url");
const fail = (status: number, error: string) =>
  Response.json({ error }, { status });
const invalid = () => fail(401, "invalid_token");
const denied = () => fail(403, "membership_required");
const conflict = () => fail(409, "request_changed");
const missing = () => fail(404, "not_found");
const limited = () => fail(429, "rate_limit");

type Operation =
  | (MemberManagement & { account: string })
  | { action: "device"; id: string }
  | { action: "token"; deviceCode: string }
  | { action: "disconnect"; token: string }
  | { action: "read"; token: string; command: MemberRead };

type RecordRow = {
  id: string;
  account_id: string;
  expires_at: Date;
  status: "new" | "pending" | "approved" | "active";
  attempts: number;
  polls: number;
  code_hash: string;
};
// Any membership check may invalidate all devices. Take the account lock
// before locking individual grants so two readers cannot wait on each other.
async function lockConnections(client: PoolClient, account: string) {
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtextextended($1,3551))",
    [account],
  );
  await lockClubRead(client, account);
}

function invalidate(client: PoolClient, account: string) {
  return client.query(
    "DELETE FROM catalogue_library_connections WHERE account_id=$1",
    [account],
  );
}

async function find(
  client: PoolClient,
  op: Exclude<Operation, { action: "create" | "list" }>,
) {
  const [condition, values] =
    "account" in op
      ? (["id=$1 AND account_id=$2", [op.id, op.account]] as const)
      : op.action === "device"
        ? (["id=$1", [op.id]] as const)
        : op.action === "token"
          ? (["device_hash=$1", [digest(op.deviceCode)]] as const)
          : ([
              "token_hash=$1 AND status='active'",
              [digest(op.token)],
            ] as const);
  if (op.action !== "disconnect" && op.action !== "revoke") {
    const owner = (
      await client.query<{ account_id: string }>(
        `SELECT account_id FROM catalogue_library_connections WHERE ${condition}`,
        [...values],
      )
    ).rows[0];
    if (!owner) return;
    await lockConnections(client, owner.account_id);
  }
  return (
    await client.query<RecordRow>(
      `SELECT * FROM catalogue_library_connections WHERE ${condition} AND expires_at>clock_timestamp() FOR UPDATE`,
      [...values],
    )
  ).rows[0];
}

async function setup(client: PoolClient, account: string, create: boolean) {
  await lockConnections(client, account);
  if (!create) {
    const result = await client.query(
      `SELECT id,status,expires_at AS "expiresAt" FROM catalogue_library_connections
  WHERE account_id=$1 AND expires_at>clock_timestamp() ORDER BY expires_at DESC`,
      [account],
    );
    if ((await clubRights(account, client)).active)
      return Response.json({ active: true, connections: result.rows });
  }
  if (!create || !(await clubRights(account, client)).active) {
    await invalidate(client, account);
    return create
      ? denied()
      : Response.json({ active: false, connections: [] });
  }
  await client.query(
    `DELETE FROM catalogue_library_connections WHERE id IN (
       SELECT id FROM catalogue_library_connections
       WHERE expires_at<=clock_timestamp() FOR UPDATE SKIP LOCKED
     )`,
  );
  const result = await client.query(
    `INSERT INTO catalogue_library_connections(id,account_id,expires_at)
 SELECT $1,$2,clock_timestamp()+interval '5 minutes'
 WHERE (SELECT count(*) FROM catalogue_library_connections WHERE account_id=$2)<8
 RETURNING id,expires_at AS "expiresAt"`,
    [random(), account],
  );
  return result.rowCount ? Response.json(result.rows[0]) : limited();
}

// Lock the grant through the membership and edition checks. Revocation uses the
// same row, even when the owner can no longer read any material.
export function memberOperation(op: Operation) {
  return catalogueTransaction(async (client) => {
    const { action } = op;
    if (action === "list" || action === "create")
      return setup(client, op.account, action === "create");
    const row = await find(client, op);
    if (!row)
      return "account" in op || action === "device" ? missing() : invalid();
    const { id, account_id: account, status } = row;
    const remove = () =>
      client.query("DELETE FROM catalogue_library_connections WHERE id=$1", [
        id,
      ]);
    if (action === "revoke" || action === "disconnect") {
      await remove();
      return Response.json({ revoked: true });
    }
    const rights = await clubRights(account, client);
    if (!rights.active) {
      await invalidate(client, account);
      return denied();
    }
    if (row.expires_at.getTime() <= Date.now()) return invalid();
    if (action === "device") {
      if (status !== "new") return conflict();
      const deviceCode = random(),
        code = randomInt(1000000).toString().padStart(6, "0");
      await client.query(
        "UPDATE catalogue_library_connections SET status='pending',device_hash=$2,code_hash=$3 WHERE id=$1",
        [id, digest(deviceCode), digest(id + code)],
      );
      return Response.json({ deviceCode, code, expiresAt: row.expires_at });
    }
    if (action === "approve") {
      if (status !== "pending") return conflict();
      if (digest(id + op.code) !== row.code_hash) {
        if (row.attempts >= 4) {
          await remove();
          return limited();
        }
        await client.query(
          "UPDATE catalogue_library_connections SET attempts=attempts+1 WHERE id=$1",
          [id],
        );
        return fail(403, "invalid_code");
      }
      await client.query(
        "UPDATE catalogue_library_connections SET status='approved',code_hash=NULL WHERE id=$1",
        [id],
      );
      return Response.json({ approved: true });
    }
    if (action === "token") {
      if (status === "pending") {
        if (row.polls >= 180) {
          await remove();
          return limited();
        }
        await client.query(
          "UPDATE catalogue_library_connections SET polls=polls+1 WHERE id=$1",
          [id],
        );
        return Response.json({ status: "pending" }, { status: 202 });
      }
      if (status !== "approved") return invalid();
      const accessToken = "clm_" + random();
      const result = await client.query<{ expires_at: Date }>(
        `UPDATE catalogue_library_connections SET status='active',
     token_hash=$2,device_hash=NULL,expires_at=least(clock_timestamp()+interval '8 hours',$3::timestamptz)
     WHERE id=$1 AND expires_at>clock_timestamp() AND ($3::timestamptz IS NULL OR $3>clock_timestamp()) RETURNING expires_at`,
        [id, digest(accessToken), rights.expires],
      );
      return result.rowCount
        ? Response.json({ accessToken, expiresAt: result.rows[0]!.expires_at })
        : invalid();
    }
    const response = await readMemberEdition(client, op.command);
    if (!(await clubRights(account, client)).active) {
      await invalidate(client, account);
      return denied();
    }
    if (row.expires_at.getTime() <= Date.now()) return invalid();
    return response;
  });
}
