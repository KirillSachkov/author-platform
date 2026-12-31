import type { PoolClient } from "pg";
import {
  type MemberRead,
  type ClubBundle,
  memberResults,
} from "../../../../../packages/contracts/club-library.js";
import { prepareClubDelivery } from "../club-library-bundle.js";
import { edition, lockTitle } from "./library.js";

function describe({
  id,
  version,
  title,
  purpose,
  required,
  optional,
}: ClubBundle | ClubBundle["components"][number]) {
  return { id, version, title, purpose, required, optional };
}
export async function readMemberEdition(
  client: PoolClient,
  command: MemberRead,
) {
  if (command.action === "search") {
    const words = command.query.toLowerCase().trim().split(/\s+/);
    const result = await client.query<{ id: string }>(
      `SELECT t.id,t.active AS version,bundle->>'title' AS title,bundle->>'purpose' AS purpose
 FROM catalogue_library_titles t JOIN catalogue_library_editions e ON t.id=e.id AND t.active=e.version
 WHERE t.id>$1 AND NOT EXISTS (
   SELECT 1 FROM unnest($2::text[]) word WHERE strpos(lower(concat_ws(' ',t.id,bundle->>'title',bundle->>'purpose',
     (SELECT string_agg(concat_ws(' ',g->>'id',g->>'title',g->>'purpose'),' ') FROM jsonb_array_elements(presentation->'collections') g),
     (SELECT string_agg(concat_ws(' ',c->>'id',c->>'title',c->>'purpose'),' ') FROM jsonb_array_elements(bundle->'components') c))),word)=0)
 ORDER BY t.id LIMIT 21 FOR SHARE OF t`,
      [command.after ?? "", words],
    );
    return Response.json(
      memberResults.parse({
        bundles: result.rows.slice(0, 20),
        next: result.rows.length > 20 ? result.rows[19]!.id : null,
      }),
    );
  }
  const { id, version } = command;
  const state = await lockTitle(client, id);
  const source =
    state?.active === version ? await edition(client, id, version) : undefined;
  if (!source)
    return Response.json({ error: "edition_unavailable" }, { status: 409 });
  if (command.action === "inspect")
    return Response.json({
      ...describe(source),
      collections: source.collections,
      introComponentId: source.introComponentId,
      guideComponentId: source.guideComponentId,
      components: source.components.map((c) => ({
        ...describe(c),
        tags: c.tags,
        overview: c.overview,
      })),
    });
  try {
    const delivery = prepareClubDelivery(source, command.choice, true);
    if (!delivery) throw new Error();
    if (command.action === "get")
      return new Response(delivery.body, {
        headers: { "Content-Type": "application/json" },
      });
    return Response.json({
      id,
      version,
      components: delivery.bundle.components.map(({ id, version, files }) => ({
        id,
        version,
        files: files.map(({ path, sha256 }) => ({ path, sha256 })),
      })),
    });
  } catch {
    return Response.json({ error: "invalid_choice" }, { status: 400 });
  }
}
