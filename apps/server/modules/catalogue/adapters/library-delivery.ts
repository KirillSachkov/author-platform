import { randomBytes, randomInt, createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  ClubBundle,
  LibraryOverview,
  LibrarySelection,
  LibraryDecision,
} from "../../../../../packages/contracts/club-library.js";
import { clubRights, tryLockClub, tryReadClub } from "../../access/index.js";
import {
  prepareClubDelivery,
  verifiedClubBundle,
} from "../club-library-bundle.js";
import { catalogueTransaction } from "./database.js";
import { edition, lockTitle } from "./library.js";

function overview(bundle: ClubBundle): LibraryOverview {
  return {
    ...bundle,
    components: bundle.components.map(
      ({
        id,
        version,
        title,
        purpose,
        required,
        optional,
        instructions,
        examples,
      }) => ({
        id,
        version,
        title,
        purpose,
        required,
        optional,
        instructions,
        examples,
      }),
    ),
  };
}
const denied = () =>
  Response.json({ error: "membership_required" }, { status: 403 });
const changed = () =>
  Response.json({ error: "selection_changed" }, { status: 409 });
const limited = () => Response.json({ error: "rate_limit" }, { status: 429 });
const randomId = () => randomBytes(24).toString("base64url");
async function member(client: PoolClient, account: string, lock = tryReadClub) {
  return (
    (await lock(client, account)) && (await clubRights(account, client)).active
  );
}

export function browseLibrary(account: string) {
  return catalogueTransaction(async (client) => {
    if (!(await member(client, account))) return denied();
    const result = await client.query<{ bundle: unknown }>(
      `SELECT bundle FROM catalogue_library_titles t JOIN catalogue_library_editions e ON t.id=e.id AND t.active=e.version ORDER BY t.id`,
    );
    return Response.json({
      bundles: result.rows.map((row) =>
        overview(verifiedClubBundle.parse(row.bundle)),
      ),
    });
  });
}

export function selectLibrary(account: string, input: LibrarySelection) {
  return catalogueTransaction(async (client) => {
    // Only selection creation serializes the per-account quota.
    if (!(await member(client, account, tryLockClub))) return denied();
    const { id, version, choice, mode } = input;
    const state = await lockTitle(client, id);
    if (state?.active !== version) return changed();
    const bundle = await edition(client, id, version);
    if (!bundle) return changed();
    let delivery;
    try {
      delivery = prepareClubDelivery(bundle, choice, true);
    } catch {
      return Response.json({ error: "invalid_choice" }, { status: 400 });
    }
    if (!delivery) return denied();
    // Requests are bounded by their selection. Keep a short grace period for expired replies.
    await client.query(
      "DELETE FROM catalogue_library_selections WHERE expires_at<clock_timestamp()-interval '1 hour'",
    );
    const selectionId = randomId();
    const result = await client.query<{ expires_at: Date }>(
      `INSERT INTO catalogue_library_selections
 (selection_id,account_id,id,version,revision,choice,mode,sha256,expires_at)
 SELECT $1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()+interval '15 minutes'
 WHERE (SELECT count(*) FROM catalogue_library_selections WHERE account_id=$2 AND expires_at>clock_timestamp())<60
 RETURNING expires_at`,
      [
        selectionId,
        account,
        id,
        version,
        state.revision,
        choice,
        mode,
        delivery.sha256,
      ],
    );
    if (!result.rowCount) return limited();
    return Response.json({
      selectionId,
      mode,
      choice,
      sha256: delivery.sha256,
      bundle: overview(delivery.bundle),
      expiresAt: result.rows[0]!.expires_at,
    });
  });
}

const missing = () => Response.json({ error: "not_found" }, { status: 404 });
const gone = () => Response.json({ error: "expired" }, { status: 410 });
const refused = () => Response.json({ error: "denied" }, { status: 403 });
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
type Selection = LibrarySelection & {
  selection_id: string;
  account_id: string;
  sha256: string;
  revision: number;
  expires_at: Date;
};

async function current(client: PoolClient, s: Selection) {
  const state = await lockTitle(client, s.id);
  return state?.active === s.version && state.revision === s.revision;
}

export function startLibrary(selectionId: string) {
  return catalogueTransaction(async (client) => {
    const s = (
      await client.query<Selection>(
        "SELECT * FROM catalogue_library_selections WHERE selection_id=$1 FOR UPDATE",
        [selectionId],
      )
    ).rows[0];
    if (!s) return missing();
    if (!(await current(client, s))) return changed();
    if (!(await member(client, s.account_id))) return denied();
    const id = randomId();
    const secret = randomBytes(32).toString("base64url");
    const code = randomInt(1000000).toString().padStart(6, "0");
    const result = await client.query<{ expires_at: Date }>(
      `INSERT INTO catalogue_library_requests
 (request_id,selection_id,secret_hash,code_hash,expires_at)
 SELECT $1,$2,$3,$4,least($5::timestamptz,clock_timestamp()+interval '5 minutes')
 WHERE $5::timestamptz>clock_timestamp() AND
 (SELECT count(*) FROM catalogue_library_requests WHERE selection_id=$2)<5
 RETURNING expires_at`,
      [id, selectionId, digest(secret), digest(id + code), s.expires_at],
    );
    const row = result.rows[0];
    if (!row) return s.expires_at.getTime() <= Date.now() ? gone() : limited();
    return Response.json({ id, secret, code, expiresAt: row.expires_at });
  });
}

type Ticket = Selection & {
  status: "pending" | "approved" | "cancelled" | "denied" | "used";
  attempts: number;
  polls: number;
  code_hash: string;
  deadline: Date;
};
type Operation =
  | (LibraryDecision & { account: string })
  | { action: "receive"; id: string; secret: string };

// Serialize decisions and redemption on the request. Hold the publication and
// membership locks until commit, before any response bytes leave the API.
export function processLibraryRequest(op: Operation) {
  return catalogueTransaction(async (client) => {
    const { id, action } = op;
    const predicate =
      action === "receive" ? "r.secret_hash=$2" : "s.account_id=$2";
    const ticket = (
      await client.query<Ticket>(
        `SELECT s.*,r.status,r.code_hash,r.attempts,r.polls,r.expires_at AS deadline
 FROM catalogue_library_requests r JOIN catalogue_library_selections s USING(selection_id)
 WHERE r.request_id=$1 AND ${predicate} FOR UPDATE OF r`,
        [id, action === "receive" ? digest(op.secret) : op.account],
      )
    ).rows[0];
    if (!ticket) return missing();
    const s = ticket;
    if (s.status === "denied") return refused();
    if (s.status === "cancelled") return gone();
    if (s.status === "used") return changed();
    if (s.deadline.getTime() <= Date.now()) return gone();
    if (action === "cancel" || action === "deny") {
      const status = action === "cancel" ? "cancelled" : "denied";
      await client.query(
        "UPDATE catalogue_library_requests SET status=$2 WHERE request_id=$1",
        [id, status],
      );
      return Response.json({ status });
    }
    if (action === "receive" && s.polls >= 180) return limited();
    if (!(await current(client, s))) return changed();
    if (!(await tryReadClub(client, s.account_id))) return changed();
    const rights = await clubRights(s.account_id, client);
    if (!rights.active) {
      await client.query(
        "UPDATE catalogue_library_requests SET status='denied' WHERE request_id=$1",
        [id],
      );
      return denied();
    }
    if (action === "receive" && s.status === "pending") {
      await client.query(
        "UPDATE catalogue_library_requests SET polls=polls+1 WHERE request_id=$1",
        [id],
      );
      return Response.json({ status: "pending" }, { status: 202 });
    }
    const bundle = await edition(client, s.id, s.version);
    if (!bundle) return changed();
    let delivery;
    try {
      delivery = prepareClubDelivery(bundle, s.choice, rights.active);
    } catch {
      return changed();
    }
    if (!delivery || delivery.sha256 !== s.sha256) return changed();
    if (action === "inspect") {
      return Response.json({
        status: s.status,
        expiresAt: s.deadline,
        selectionId: s.selection_id,
        sha256: s.sha256,
        mode: s.mode,
        choice: s.choice,
        bundle: overview(delivery.bundle),
      });
    }
    if (action === "approve") {
      if (
        s.status !== "pending" ||
        op.sha256 !== s.sha256 ||
        op.mode !== s.mode
      )
        return changed();
      if (s.code_hash !== digest(id + op.code)) {
        await client.query(
          `UPDATE catalogue_library_requests SET attempts=attempts+1,
 status=CASE WHEN attempts>=4 THEN 'denied' ELSE status END WHERE request_id=$1`,
          [id],
        );
        return s.attempts >= 4
          ? limited()
          : Response.json({ error: "invalid_code" }, { status: 403 });
      }
    }
    const status = action === "approve" ? "approved" : "used";
    const result = await client.query(
      `UPDATE catalogue_library_requests SET status=$2
 WHERE request_id=$1 AND expires_at>clock_timestamp()
 AND ($3::timestamptz IS NULL OR $3::timestamptz>clock_timestamp())`,
      [id, status, rights.expires],
    );
    if (!result.rowCount)
      return s.deadline.getTime() <= Date.now() ? gone() : denied();
    return action === "approve"
      ? Response.json({ status })
      : new Response(delivery.body, {
          headers: { "Content-Type": "application/json" },
        });
  });
}
