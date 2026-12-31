import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  ClubBundle,
  LibraryOverview,
  LibrarySelection,
} from "../../../../../packages/contracts/club-library.js";
import { clubRights, tryLockClub } from "../../access/index.js";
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
async function member(client: PoolClient, account: string) {
  return (
    (await tryLockClub(client, account)) &&
    (await clubRights(account, client)).active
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
    if (!(await member(client, account))) return denied();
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
