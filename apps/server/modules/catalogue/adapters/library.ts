import { lockCurrentAccount } from "../../identity/index.js";
import { clubRights, lockClubRead } from "../../access/index.js";
import type { PoolClient } from "pg";
import {
  componentLinks,
  type ClubBundle,
  type ComponentRef,
  type LibraryAuthorCommand,
} from "../../../../../packages/contracts/club-library.js";
import { verifiedClubBundle } from "../club-library-bundle.js";
import { personalData } from "../edition-privacy.js";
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

// Preserve author order when restoring the exact v1 payload for validation.
export const partPresentation = `CASE WHEN component_overviews ? (c->>'id')
 THEN jsonb_build_object('overview',component_overviews->(c->>'id'))
 ELSE '{}'::jsonb END ||
 CASE WHEN component_tags ? (c->>'id')
 THEN jsonb_build_object('tags',component_tags->(c->>'id'))
 ELSE '{}'::jsonb END`;
export const editionDocument = `presentation || CASE WHEN component_overviews='{}' AND component_tags='{}' THEN bundle ELSE
 jsonb_set(bundle,'{components}',(SELECT jsonb_agg(c || ${partPresentation} ORDER BY n)
 FROM jsonb_array_elements(bundle->'components') WITH ORDINALITY AS parts(c,n))) END AS bundle`;

// A delivery never reads the showcase, so nothing in it can hold files back.
export async function edition(
  client: PoolClient,
  id: string,
  version: string,
  complete = false,
) {
  const row = (
    await client.query<{ bundle: object; showcase: unknown }>(
      `SELECT ${editionDocument}${complete ? ",showcase" : ""} FROM catalogue_library_editions WHERE id=$1 AND version=$2`,
      [id, version],
    )
  ).rows[0];
  if (!row) return;
  const result = verifiedClubBundle.safeParse(
    row.showcase ? { ...row.bundle, showcase: row.showcase } : row.bundle,
  );
  if (
    result.success &&
    result.data.id === id &&
    result.data.version === version
  )
    return result.data;
  return undefined;
}

// Only current titles are needed for the picker and for lesson links. A lesson
// may also hold a retired address: it opens the page that explains the change.
async function links(client: PoolClient, refs?: ComponentRef[]) {
  const rows = await client.query(
    `SELECT t.id AS "bundleId", t.active AS "bundleVersion", bundle->>'title' AS "bundleTitle",
 c->>'id' AS "componentId", coalesce(c->>'version',t.active) AS version, c->>'title' AS title
 FROM catalogue_library_titles t JOIN catalogue_library_editions e ON t.id=e.id AND t.active=e.version,
 LATERAL (SELECT jsonb_array_elements(bundle->'components') UNION ALL
  SELECT jsonb_array_elements(coalesce(showcase->'retired','[]')) WHERE $1::text[] IS NOT NULL) parts(c)
 WHERE ($1::text[] IS NULL OR (t.id || '/' || (c->>'id'))=ANY($1))
 ORDER BY t.id, title FOR SHARE OF t`,
    [refs?.map((r) => r.bundleId + "/" + r.componentId) ?? null],
  );
  return componentLinks.parse(rows.rows);
}
export function publishedComponents(refs: ComponentRef[]) {
  return catalogueTransaction((client) => links(client, refs));
}

// Authoring uses publishedComponents independently of reader membership.
export function lessonComponents(
  { accountId: account, role }: { accountId: string; role: "author" | "buyer" },
  refs: ComponentRef[],
) {
  return catalogueTransaction(async (client) => {
    // A placement check skips recordVisit, including its current-account guard.
    if (!(await lockCurrentAccount(client.query.bind(client), account)))
      return null;
    if (!refs.length) return [];
    if (role === "author") return links(client, refs);
    await lockClubRead(client, account);
    const items = await links(client, refs);
    return (await clubRights(account, client)).active ? items : [];
  });
}

export function editLibrary(command: LibraryAuthorCommand) {
  const conflict = () =>
    Response.json({ error: "version_conflict" }, { status: 409 });
  return catalogueTransaction(async (client) => {
    if (command.action === "components")
      return Response.json({ components: await links(client) });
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
      const places = personalData(bundle);
      // Only places: the values are private and stay with the author.
      if (places.length)
        return Response.json(
          { error: "personal_data", places: places.slice(0, 50) },
          { status: 400 },
        );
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
 AND (old<>candidate-'overview'-'tags' OR
      e.component_tags->(old->>'id') IS DISTINCT FROM candidate->'tags' OR
      e.component_overviews->(old->>'id') IS DISTINCT FROM candidate->'overview') LIMIT 1`,
        [id, JSON.stringify(bundle.components)],
      );
      if (collision.rowCount) return conflict();
      const overviews = new Map<
        string,
        ClubBundle["components"][number]["overview"]
      >();
      const {
        collections,
        introComponentId,
        guideComponentId,
        showcase,
        ...document
      } = bundle;
      const presentation = { collections, introComponentId, guideComponentId };
      const categories = new Map<string, string[]>();
      const components = bundle.components.map(({ overview, tags, ...c }) => {
        if (tags) categories.set(c.id, tags);
        if (overview) overviews.set(c.id, overview);
        return c;
      });
      const saved = await client.query(
        `INSERT INTO catalogue_library_editions(id,version,bundle,component_overviews,presentation,component_tags,showcase) VALUES($1,$2,$3,$4,$5,$6,$7)
 ON CONFLICT DO NOTHING`,
        [
          id,
          version,
          { ...document, components },
          Object.fromEntries(overviews),
          presentation,
          Object.fromEntries(categories),
          showcase ?? null,
        ],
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
    const bundle = await edition(client, id, version, true);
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
