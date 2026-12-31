import type { PoolClient } from "pg";
import type { LibraryAuthorCommand } from "../../../../../packages/contracts/club-library.js";
import { verifiedClubBundle } from "../club-library-bundle.js";
import { catalogueTransaction } from "./database.js";

type State = { active: string | null; revision: number };
export async function lockTitle(client: PoolClient, id: string, write = false) {
  return (
    await client.query<State>(
      "SELECT active,revision FROM catalogue_library_titles WHERE id=$1 FOR " +
        (write ? "UPDATE" : "SHARE"),
      [id],
    )
  ).rows[0];
}

export async function edition(client: PoolClient, id: string, version: string) {
  const row = (
    await client.query<{ bundle: unknown }>(
      "SELECT bundle FROM catalogue_library_editions WHERE id=$1 AND version=$2",
      [id, version],
    )
  ).rows[0];
  if (!row) return;
  const result = verifiedClubBundle.safeParse(row.bundle);
  if (
    result.success &&
    result.data.id === id &&
    result.data.version === version
  )
    return result.data;
  return undefined;
}

export function editLibrary(command: LibraryAuthorCommand) {
  const conflict = () =>
    Response.json({ error: "version_conflict" }, { status: 409 });
  return catalogueTransaction(async (client) => {
    if (command.action === "bundles") {
      const editions = (
        await client.query(`SELECT t.id,version,bundle->>'title' AS title,active,revision
 FROM catalogue_library_titles t JOIN catalogue_library_editions USING(id) ORDER BY t.id,string_to_array(version,'.')::int[] DESC`)
      ).rows;
      return Response.json({ editions });
    }
    if (command.action === "uploadBundle") {
      const result = verifiedClubBundle.safeParse(command.bundle);
      if (!result.success)
        return Response.json({ error: "invalid_bundle" }, { status: 400 });
      const bundle = result.data;
      const { id, version, title } = bundle;
      await client.query(
        "INSERT INTO catalogue_library_titles(id) VALUES($1) ON CONFLICT DO NOTHING",
        [id],
      );
      const state = await lockTitle(client, id, true);
      // Under the title lock compare every earlier occurrence, including withdrawn editions.
      const collision = await client.query(
        `SELECT 1 FROM catalogue_library_editions e,
 LATERAL jsonb_array_elements(e.bundle->'components') old,
 jsonb_array_elements($2::jsonb) candidate
 WHERE e.id=$1 AND old->>'id'=candidate->>'id' AND old->>'version'=candidate->>'version'
 AND old<>candidate LIMIT 1`,
        [id, JSON.stringify(bundle.components)],
      );
      if (collision.rowCount) return conflict();
      const saved = await client.query(
        `INSERT INTO catalogue_library_editions(id,version,bundle) VALUES($1,$2,$3)
 ON CONFLICT DO NOTHING`,
        [id, version, bundle],
      );
      return saved.rowCount
        ? Response.json({ id, version, title, ...state })
        : conflict();
    }
    const { id, version } = command;
    const state = await lockTitle(
      client,
      id,
      command.action !== "previewBundle",
    );
    const bundle = await edition(client, id, version);
    if (!state || !bundle)
      return Response.json({ error: "edition_unavailable" }, { status: 404 });
    if (command.action === "previewBundle")
      return Response.json({ bundle, ...state });
    if (
      command.expectedRevision !== state.revision ||
      (command.action === "hideBundle"
        ? state.active !== version
        : state.active === version)
    )
      return conflict();
    const active = command.action === "hideBundle" ? null : version;
    await client.query(
      "UPDATE catalogue_library_titles SET active=$2,revision=revision+1 WHERE id=$1",
      [id, active],
    );
    return Response.json({
      id,
      version,
      title: bundle.title,
      active,
      revision: state.revision + 1,
    });
  });
}
