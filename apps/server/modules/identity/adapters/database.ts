import { Pool } from "pg";

export const database = new Pool({
  options: "-c search_path=identity",
  connectionTimeoutMillis: 3000,
  idleTimeoutMillis: 5000,
  allowExitOnIdle: true,
});

export async function isAuthor(accountId: string) {
  const result = await database.query(
    "SELECT 1 FROM identity.author WHERE user_id = $1",
    [accountId],
  );
  return result.rowCount === 1;
}

export async function reserveDelivery(addressKey: string) {
  await database.query(
    "DELETE FROM identity.mail_window WHERE started_at <= now() - interval '1 minute'",
  );
  const result = await database.query(
    `INSERT INTO identity.mail_window (address_key, started_at, sent) VALUES ($1, now(), 1)
     ON CONFLICT (address_key) DO UPDATE SET sent = mail_window.sent + 1 WHERE mail_window.sent < 3`,
    [addressKey],
  );
  return result.rowCount === 1;
}

// An operator can repeat a grant to the same verified cabinet. Replacing a
// different author requires first explicitly revoking that cabinet's grant.
export async function configureAuthor(
  action: "grant" | "revoke",
  email: string,
) {
  const result =
    action === "grant"
      ? await database.query(
          `INSERT INTO identity.author (user_id)
     SELECT id FROM identity."user" WHERE email = $1 AND "emailVerified"
     ON CONFLICT (singleton) DO UPDATE SET user_id = EXCLUDED.user_id
     WHERE author.user_id = EXCLUDED.user_id`,
          [email],
        )
      : await database.query(
          `DELETE FROM identity.author USING identity."user" u WHERE user_id = u.id AND u.email = $1`,
          [email],
        );
  return result.rowCount === 1;
}
