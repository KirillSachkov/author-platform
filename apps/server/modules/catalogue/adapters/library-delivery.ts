import {
  archiveName,
  catalogueOutline,
  projectClubBundle,
} from "../../../../../packages/contracts/club-library.js";
import { randomBytes, randomInt, createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  ClubBundle,
  LibraryDownload,
  LibraryTarget,
  LibraryBookmark,
  LibrarySelection,
  LibraryIntent,
  ExplicitChoice,
  LibraryDecision,
} from "../../../../../packages/contracts/club-library.js";
import {
  featuredTools,
  type Showcase,
} from "../../../../../packages/contracts/showcase.js";
import { lockCurrentAccount } from "../../identity/index.js";
import { clubRights, lockClubRead } from "../../access/index.js";
import {
  overview,
  skillInfo,
  prepareClubDelivery,
  verifiedClubBundle,
} from "../club-library-bundle.js";
import { savedResources, saveResourceBookmark } from "../../learning/index.js";
import { clubArchive } from "../club-archive.js";
import { catalogueTransaction } from "./database.js";
import {
  edition,
  editionDocument,
  partPresentation,
  lockTitle,
} from "./library.js";

const denied = () =>
  Response.json({ error: "membership_required" }, { status: 403 });
const changed = () =>
  Response.json({ error: "selection_changed" }, { status: 409 });
const limited = () => Response.json({ error: "rate_limit" }, { status: 429 });
const randomId = () => randomBytes(24).toString("base64url");
async function member(client: PoolClient, account: string) {
  await lockClubRead(client, account);
  return (await clubRights(account, client)).active;
}

// The author reads the section without a subscription. A one-time request and a
// connection of an agent stay with members.
type Reader = { accountId: string; role: string };
async function reads(client: PoolClient, { accountId, role }: Reader) {
  return role === "author" || member(client, accountId);
}

// Serialize first, then check the current term just before returning private data.
async function checked(client: PoolClient, reader: Reader, response: Response) {
  return reader.role === "author" ||
    (await clubRights(reader.accountId, client)).active
    ? response
    : denied();
}

// Stable across editions. The UUIDv8 namespace is separate from ordinary
// UUIDv4 resources, and follows the same account merge as their bookmarks.
function bookmarkId(target: LibraryTarget) {
  const part = "componentId" in target ? target.componentId : "";
  const hex = createHash("sha256")
    .update("club-library/" + target.id + "/" + part)
    .digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "8" + hex.slice(13, 16),
    "8" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}

// Do not transfer every file, instruction and example from PostgreSQL to
// render the grid. The original feed remains available to older clients.
const outlineDocument = `presentation || jsonb_set(bundle-'access'-'format','{components}',
 (SELECT jsonb_agg((c-'files'-'instructions'-'examples') ||
 CASE WHEN cardinality($1::text[])=0 THEN '{}'::jsonb
 ELSE jsonb_build_object('matched',ARRAY(
   SELECT word FROM unnest($1::text[]) word
   WHERE strpos(lower(concat_ws(' ',c->'instructions'->>'setup',c->'instructions'->>'explain',
    c->'instructions'->>'adapt',c->'instructions'->>'diagnose',c->'instructions'->>'update',
    (SELECT string_agg(example,' ') FROM jsonb_array_elements_text(c->'examples') example))),word)>0
 )) END ||
 ${partPresentation} ORDER BY n)
 FROM jsonb_array_elements(bundle->'components') WITH ORDINALITY AS parts(c,n))) AS bundle`;

// The pictures stay behind: a page asks for each by its own address.
const showcaseDocument = `CASE WHEN showcase ? 'images' THEN jsonb_set(showcase,'{images}',
 (SELECT coalesce(jsonb_agg(i-'data' ORDER BY n),'[]') FROM jsonb_array_elements(showcase->'images') WITH ORDINALITY AS pictures(i,n)))
 ELSE showcase END AS showcase`;

export function browseLibrary(reader: Reader, compact = false, query = "") {
  return catalogueTransaction(async (client) => {
    if (!(await reads(client, reader))) return denied();
    const result = await client.query<{
      bundle: object;
      showcase?: Showcase | null;
    }>(
      `SELECT ${compact ? outlineDocument + "," + showcaseDocument : editionDocument} FROM catalogue_library_titles t JOIN catalogue_library_editions e ON t.id=e.id AND t.active=e.version ORDER BY t.id FOR SHARE OF t`,
      compact ? [query.toLowerCase().split(/\s+/).filter(Boolean)] : [],
    );
    const bundles = result.rows.map((row) =>
      compact
        ? catalogueOutline.parse(
            row.showcase
              ? { ...row.bundle, showcase: row.showcase }
              : row.bundle,
          )
        : overview(verifiedClubBundle.parse(row.bundle)),
    );
    const saved = await savedResources(reader.accountId);
    const bookmarks: LibraryTarget[] = [];
    for (const { id, version, components, ...rest } of bundles) {
      const retired = "showcase" in rest ? rest.showcase?.retired : undefined;
      const targets: LibraryTarget[] = [
        { id, version, whole: true },
        ...[...components, ...(retired ?? [])].map((c) => ({
          id,
          version,
          componentId: c.id,
        })),
      ];
      for (const target of targets)
        if (saved.has(bookmarkId(target))) bookmarks.push(target);
    }
    return checked(client, reader, Response.json({ bundles, bookmarks }));
  });
}

/** What the author put on Home, in the author's order. */
export function browseFeatured(reader: Reader) {
  return catalogueTransaction(async (client) => {
    if (!(await reads(client, reader))) return denied();
    const { rows } = await client.query<Record<string, unknown>>(
      `SELECT e.id AS "bundleId",e.version,part->>'title' AS title,entry->>'id' AS id,
 entry->>'kind' AS kind,entry->>'summary' AS summary,entry->'icon' AS icon
 FROM catalogue_library_titles t JOIN catalogue_library_editions e ON t.id=e.id AND t.active=e.version,
 LATERAL jsonb_array_elements_text(showcase->'featured'->'home') WITH ORDINALITY AS home(id,n),
 LATERAL jsonb_array_elements(showcase->'entries') entry,
 LATERAL jsonb_array_elements(bundle->'components') part
 WHERE entry->>'id'=home.id AND part->>'id'=home.id ORDER BY t.id,n LIMIT 6 FOR SHARE OF t`,
    );
    const tools = rows.map(({ icon, ...row }) =>
      icon ? { ...row, icon } : row,
    );
    return checked(
      client,
      reader,
      Response.json(featuredTools.parse({ tools })),
    );
  });
}

export function libraryPicture(
  reader: Reader,
  [id, version, image]: [string, string, string],
) {
  return catalogueTransaction(async (client) => {
    if (!(await reads(client, reader))) return denied();
    const state = await lockTitle(client, id);
    if (state?.active !== version) return changed();
    const row = (
      await client.query<{ data: string }>(
        `SELECT i->>'data' AS data FROM catalogue_library_editions,
 LATERAL jsonb_array_elements(showcase->'images') i
 WHERE id=$1 AND version=$2 AND i->>'id'=$3`,
        [id, version, image],
      )
    ).rows[0];
    if (!row) return missing();
    return checked(
      client,
      reader,
      new Response(Buffer.from(row.data, "base64"), {
        headers: {
          "Content-Type": "image/webp",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      }),
    );
  });
}

// The system took the place of the whole edition. A bookmark on either is the
// same one, and a retired page can only lose its bookmark.
async function bookmarkTargets(client: PoolClient, target: LibraryBookmark) {
  const row = (
    await client.query<{ system: string | null; retired: string[] }>(
      `SELECT (SELECT entry->>'id' FROM jsonb_array_elements(showcase->'entries') entry WHERE entry->>'kind'='system') AS system,
 ARRAY(SELECT page->>'id' FROM jsonb_array_elements(showcase->'retired') page) AS retired
 FROM catalogue_library_editions WHERE id=$1 AND version=$2`,
      [target.id, target.version],
    )
  ).rows[0];
  const { id, version } = target;
  const system = row?.system;
  const same =
    system &&
    ("whole" in target || target.componentId === system) &&
    !target.saved;
  return {
    targets: same
      ? [
          { id, version, whole: true as const },
          { id, version, componentId: system },
        ]
      : [target],
    retired: new Set(row?.retired),
  };
}

export function libraryAction(
  reader: Reader,
  target: LibraryDownload | LibraryBookmark,
  operation: "download" | "bookmark" | "files" | { path: string },
) {
  const account = reader.accountId;
  return catalogueTransaction(async (client) => {
    // A write also locks the account in learning. Match the user → club
    // order of account merge and roster release before taking the shared lock.
    if (
      "saved" in target &&
      !(await lockCurrentAccount(client.query.bind(client), account))
    )
      return denied();
    if (!(await reads(client, reader))) return denied();
    const { id, version } = target;
    const state = await lockTitle(client, id);
    if (state?.active !== version) return changed();
    const bundle = await edition(client, id, version);
    if (!bundle) return changed();
    const known = new Set(bundle.components.map((c) => c.id));
    const marks =
      "saved" in target ? await bookmarkTargets(client, target) : undefined;
    if (
      "componentId" in target &&
      !known.has(target.componentId) &&
      !(
        "saved" in target &&
        !target.saved &&
        marks?.retired.has(target.componentId)
      )
    )
      return missing();
    if ("components" in target && target.components.some((c) => !known.has(c)))
      return missing();
    if (
      "collectionId" in target &&
      !bundle.collections?.some((c) => c.id === target.collectionId)
    )
      return missing();
    if ("saved" in target) {
      for (const mark of marks!.targets)
        if (
          !(await saveResourceBookmark(
            account,
            bookmarkId(mark),
            target.saved,
            client.query.bind(client),
          ))
        )
          return denied();
      return Response.json(target);
    }
    if (operation === "files" || typeof operation === "object") {
      const selected = projectClubBundle(
        bundle,
        scope(
          "componentId" in target ? target.componentId : undefined,
          "collectionId" in target ? target.collectionId : undefined,
        ),
      );
      const files = selected.components.flatMap((c) => c.files);
      if (operation === "files")
        return checked(
          client,
          reader,
          Response.json({
            bundle: overview(selected),
            files: files.map((f) => ({
              path: f.path,
              sha256: f.sha256,
              skill: skillInfo(f),
            })),
          }),
        );
      // Exact lookup in the authorised projection. Never open a filesystem path.
      const file = files.find((f) => f.path === operation.path);
      return file ? checked(client, reader, Response.json(file)) : missing();
    }
    const bytes = await clubArchive(
      bundle,
      "whole" in target ? { whole: true } : target,
    );
    return checked(
      client,
      reader,
      new Response(Buffer.from(bytes), {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition":
            'attachment; filename="' + archiveName(target) + '"',
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      }),
    );
  });
}

export function selectLibrary(
  account: string,
  input: LibrarySelection | LibraryIntent,
) {
  return catalogueTransaction(async (client) => {
    // Quotas serialize writers without excluding concurrent membership reads.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,355))",
      [account],
    );
    if (!(await member(client, account))) return denied();
    const { id, version } = input;
    const legacy = "choice" in input;
    const mode = legacy ? input.mode : "dialog";
    const choice = legacy
      ? input.choice
      : { componentId: input.componentId, collectionId: input.collectionId };
    const state = await lockTitle(client, id);
    if (state?.active !== version) return changed();
    const bundle = await edition(client, id, version);
    if (!bundle) return changed();
    let delivery;
    try {
      delivery = prepareClubDelivery(
        bundle,
        legacy ? choice : scope(input.componentId, input.collectionId),
        true,
      );
    } catch {
      return Response.json({ error: "invalid_choice" }, { status: 400 });
    }
    if (!delivery) return denied();
    // Requests are bounded by their selection. Keep a short grace period for expired replies.
    await client.query(
      "DELETE FROM catalogue_library_selections WHERE selection_id IN (SELECT selection_id FROM catalogue_library_selections WHERE expires_at<statement_timestamp()-interval '1 hour' LIMIT 100 FOR UPDATE SKIP LOCKED)",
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
    const response = Response.json({
      selectionId,
      ...(legacy
        ? { mode, choice, sha256: delivery.sha256 }
        : { componentId: input.componentId, collectionId: input.collectionId }),
      bundle: overview(delivery.bundle),
      expiresAt: result.rows[0]!.expires_at,
    });
    if ((await clubRights(account, client)).active) return response;
    await client.query(
      "DELETE FROM catalogue_library_selections WHERE selection_id=$1",
      [selectionId],
    );
    return denied();
  });
}

const missing = () => Response.json({ error: "not_found" }, { status: 404 });
const gone = () => Response.json({ error: "expired" }, { status: 410 });
const refused = () => Response.json({ error: "denied" }, { status: 403 });
const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const scope = (root?: string, collectionId?: string): ExplicitChoice =>
  collectionId
    ? { collectionId }
    : root
      ? { components: [root] }
      : { whole: true };
type Selection = (
  | LibrarySelection
  | (LibraryIntent & {
      mode: "dialog";
      choice: { componentId?: string; collectionId?: string };
    })
) & {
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

// An intent pins the authorised scope. A ticket pins a single projection of it.
function projectIntent(
  s: Selection,
  bundle: ClubBundle,
  choice: ExplicitChoice,
) {
  if (s.mode !== "dialog") return null;
  const { componentId: root, collectionId } = s.choice;
  if (
    collectionId &&
    (!("collectionId" in choice) || choice.collectionId !== collectionId)
  )
    return null;
  if (
    root &&
    (!("components" in choice) ||
      choice.components.length !== 1 ||
      choice.components[0] !== root)
  )
    return null;
  const source = prepareClubDelivery(bundle, scope(root, collectionId), true);
  if (!source || source.sha256 !== s.sha256) return null;
  return prepareClubDelivery(source.bundle, choice, true);
}

export function startLibrary(selectionId: string, choice?: ExplicitChoice) {
  return catalogueTransaction(async (client) => {
    const s = (
      await client.query<Selection>(
        "SELECT * FROM catalogue_library_selections WHERE selection_id=$1 FOR UPDATE",
        [selectionId],
      )
    ).rows[0];
    if (!s) return missing();
    if (!(await member(client, s.account_id))) return denied();
    if (!(await current(client, s))) return changed();
    const invalid = () =>
      Response.json({ error: "invalid_choice" }, { status: 400 });
    let hash: string | undefined;
    if (s.mode === "dialog") {
      if (!choice) return invalid();
      const bundle = await edition(client, s.id, s.version);
      if (!bundle) return changed();
      try {
        hash = projectIntent(s, bundle, choice)?.sha256;
      } catch {
        return invalid();
      }
      if (!hash) return invalid();
    } else if (choice) return invalid();
    const id = randomId();
    const secret = randomBytes(32).toString("base64url");
    const code = randomInt(1000000).toString().padStart(6, "0");
    const result = await client.query<{ expires_at: Date }>(
      `INSERT INTO catalogue_library_requests
 (request_id,selection_id,secret_hash,code_hash,choice,sha256,expires_at)
 SELECT $1,$2,$3,$4,$6,$7,least($5::timestamptz,clock_timestamp()+interval '5 minutes')
 WHERE $5::timestamptz>clock_timestamp() AND
 (SELECT count(*) FROM catalogue_library_requests WHERE selection_id=$2)<5
 RETURNING expires_at`,
      [
        id,
        selectionId,
        digest(secret),
        digest(id + code),
        s.expires_at,
        choice,
        hash,
      ],
    );
    const row = result.rows[0];
    if (!row) return s.expires_at.getTime() <= Date.now() ? gone() : limited();
    return Response.json({
      id,
      secret,
      code,
      sha256: hash,
      expiresAt: row.expires_at,
    });
  });
}

type Ticket = Selection & {
  request_choice: ExplicitChoice | null;
  request_hash: string | null;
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
        `SELECT s.*,r.choice AS request_choice,r.sha256 AS request_hash,r.status,r.code_hash,r.attempts,r.polls,r.expires_at AS deadline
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
    await lockClubRead(client, s.account_id);
    if (!(await current(client, s))) return changed();
    const rights = await clubRights(s.account_id, client);
    const revoke = async () => {
      await client.query(
        "UPDATE catalogue_library_requests SET status='denied' WHERE request_id=$1",
        [id],
      );
      return denied();
    };
    if (!rights.active) return revoke();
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
      if (s.mode === "dialog") {
        if (!s.request_choice || !s.request_hash) return changed();
        delivery = projectIntent(s, bundle, s.request_choice);
      } else {
        if (s.request_choice || s.request_hash) return changed();
        delivery = prepareClubDelivery(bundle, s.choice, rights.active);
      }
    } catch {
      return changed();
    }
    const sha256 = s.request_hash ?? s.sha256;
    if (!delivery || delivery.sha256 !== sha256) return changed();
    if (action === "inspect") {
      const response = Response.json({
        status: s.status,
        expiresAt: s.deadline,
        selectionId: s.selection_id,
        sha256,
        mode: s.mode,
        choice: s.request_choice ?? s.choice,
        bundle: overview(delivery.bundle),
      });
      if (!(await clubRights(s.account_id, client)).active) return revoke();
      return s.deadline.getTime() <= Date.now() ? gone() : response;
    }
    if (action === "approve") {
      if (s.status !== "pending" || op.sha256 !== sha256 || op.mode !== s.mode)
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
      return s.deadline.getTime() <= Date.now() ? gone() : revoke();
    return action === "approve"
      ? Response.json({ status })
      : new Response(delivery.body, {
          headers: { "Content-Type": "application/json" },
        });
  });
}
