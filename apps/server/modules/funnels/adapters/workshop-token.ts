import { createHash, randomBytes } from "node:crypto";
import { Pool, type PoolClient } from "pg";

const tickets = new Pool({ allowExitOnIdle: true });
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export async function workshopLink(
  db: PoolClient,
  bot: string,
  contact?: string,
) {
  const url = new URL(
    "/workshop",
    process.env.RECOVERY_PUBLIC_ORIGIN ||
      process.env.BETTER_AUTH_URL ||
      "http://localhost",
  );
  if (contact) {
    const token = randomBytes(32).toString("base64url");
    await db.query(
      "DELETE FROM funnels.workshop_ticket WHERE expires_at <= now()",
    );
    await db.query(
      `INSERT INTO funnels.workshop_ticket(digest,bot,contact_id,expires_at)
      VALUES ($1,$2,$3,now()+interval '24 hours')`,
      [digest(token), bot, contact],
    );
    url.hash = "token=" + token;
  }
  return url.href;
}

// A workshop ticket never signs the recipient into a cabinet.
export async function workshopSubject(token: string) {
  if (!/^[\w-]{43}$/.test(token)) return;
  const { rows } = await tickets.query<{ contact_id: string }>(
    `SELECT contact_id FROM funnels.workshop_ticket
    WHERE digest=$1 AND bot=$2 AND expires_at>clock_timestamp()`,
    [digest(token), process.env.TELEGRAM_BOT_ID ?? "controlled"],
  );
  return rows[0] ? "bot:" + rows[0].contact_id : undefined;
}
