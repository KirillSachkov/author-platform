import { catalogueAccount } from "./catalogue-account.js";
import {
  guideCommand,
  visibleSections,
  type Guide,
  type ReaderGuide,
  type TargetCard,
} from "../../../../packages/contracts/club-guides.js";
import { readJson } from "../../../../packages/runtime/read-json.js";
import {
  clubSelections,
  changeSelections,
  lessonAccess,
} from "../access/index.js";
import { authorizeAuthor } from "../delegation/index.js";

import { publishedLessonSummaries } from "../materials/index.js";
import { placements } from "../../../../packages/contracts/programmes.js";
import {
  clubGuides,
  materialCategories,
  categorizeMaterials,
  publishedProgrammes,
  writeClubGuide,
} from "./adapters/database.js";
import { communityRights, clubRights } from "../access/index.js";
import { clubCommunityParts } from "../community/index.js";

async function catalogue(
  account: { role: "author" | "buyer"; accountId: string },
  preferredCourse: string | null = null,
) {
  const [guides, programmes, lessons, access] = await Promise.all([
    clubGuides(),
    publishedProgrammes(),
    publishedLessonSummaries(),
    lessonAccess(account),
  ]);
  const targets: TargetCard[] = [];
  const courseByMaterial = new Map<string, string>();
  for (const c of programmes) {
    if (!access.allowsCourse(c.id)) continue;
    targets.push({
      kind: "course",
      id: c.id,
      title: c.title,
      route: "/courses/" + c.id + "?published=1",
    });
    for (const p of placements(c.published ?? [])) {
      if (
        preferredCourse &&
        courseByMaterial.get(p.materialId) === preferredCourse
      )
        continue;
      courseByMaterial.set(p.materialId, c.id);
    }
  }
  for (const m of lessons) {
    const course = courseByMaterial.get(m.id);
    if (access.allows("published", m.open, course ? [course] : [], m.id))
      targets.push({
        kind: "material",
        id: m.id,
        title: m.title,
        route: course
          ? "/courses/" + course + "/lessons/" + m.id
          : "/lessons/" + m.id,
      });
  }
  const communities = await communityRights(account.accountId);
  for (const chat of clubCommunityParts()) {
    if (account.role === "author" || communities.has(chat.id))
      targets.push({
        kind: "community",
        id: chat.id,
        title: chat.title,
        route: "/communities/" + chat.id,
      });
  }
  return { guides, targets };
}

function collectionTargets(guides: Guide[], targets: TargetCard[]) {
  return guides.flatMap((g) =>
    g.kind === "collection" &&
    g.published &&
    visibleSections(g.published.sections, targets).length
      ? [
          {
            kind: "collection" as const,
            id: g.id,
            title: g.published.title,
            route: "/club/collections/" + g.id,
          },
        ]
      : [],
  );
}

export async function readerGuides(
  account: { role: "author" | "buyer"; accountId: string },
  scope: string | null,
): Promise<ReaderGuide[]> {
  const club =
    account.role === "author" ||
    Boolean((await clubRights(account.accountId)).active);
  if (!scope && !club) return [];
  const { guides, targets } = await catalogue(account, scope);
  if (scope && !targets.some((t) => t.kind === "course" && t.id === scope))
    return [];
  if (club) targets.push(...collectionTargets(guides, targets));
  return guides.flatMap((g) => {
    if (!g.published || g.scope !== scope) return [];
    const sections = visibleSections(g.published.sections, targets);
    return sections.length
      ? [
          {
            id: g.id,
            kind: g.kind,
            title: g.published.title,
            cover: g.published.cover,
            sections,
          },
        ]
      : [];
  });
}

export async function handleClubGuides(req: Request) {
  const fail = (status: number, error: string) =>
    Response.json({ error }, { status });
  if (req.method === "GET") {
    const account = await catalogueAccount(req.headers);
    if (!account) return fail(401, "sign_in_required");
    const scope = new URL(req.url).searchParams.get("course");
    const result = await readerGuides(account, scope);
    return Response.json({ guides: result });
  }
  if (req.method !== "POST") return fail(405, "method");
  const auth = await authorizeAuthor(req.headers);
  if (auth instanceof Response) return auth;
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
    return fail(415, "json_required");
  const parsed = guideCommand.safeParse(await readJson(req, 160000));
  if (!parsed.success) return fail(400, "invalid_command");
  const cmd = parsed.data;
  const { targets, guides } = await catalogue({
    role: "author",
    accountId: auth.accountId,
  });
  targets.push(...collectionTargets(guides, targets));
  if (cmd.action === "list") {
    const rows = await clubSelections();
    const categories = await materialCategories(
      rows.filter((r) => r.kind === "material").map((r) => r.id),
    );
    return Response.json({
      guides,
      targets,
      selections: rows.map((r) => ({
        ...r,
        category: categories.get(r.id) ?? null,
      })),
    });
  }
  const allowed = new Set(targets.map((t) => t.kind + t.id));
  if (cmd.action === "categorize") {
    if (cmd.ids.some((id) => !allowed.has("material" + id)))
      return fail(404, "unknown_target");
    await categorizeMaterials(cmd.ids, cmd.category);
    return Response.json({ ok: true });
  }
  if (cmd.action === "include" || cmd.action === "archive") {
    if (cmd.items.some((i) => !allowed.has(i.kind + i.id)))
      return fail(404, "unknown_target");
    await changeSelections(cmd.items, cmd.action);
    return Response.json({ ok: true });
  }
  if (
    cmd.action === "create" &&
    cmd.scope &&
    (cmd.kind !== "navigation" || !allowed.has("course" + cmd.scope))
  )
    return fail(400, "invalid_scope");
  if (cmd.action !== "create") {
    const existing = guides.find((g) => g.id === cmd.id);
    if (!existing) return fail(404, "not_found");
    if (existing.version !== cmd.version) return fail(409, "guide_conflict");
    const draft = cmd.action === "save" ? cmd.draft : existing.draft;
    if (
      draft.sections.some((s) =>
        s.steps.some(
          (t) =>
            !allowed.has(t.kind + t.id) ||
            (existing.kind === "collection" && t.kind !== "material"),
        ),
      )
    )
      return fail(400, "invalid_target");
  }
  const result = await writeClubGuide(cmd);
  return result ? Response.json(result) : fail(409, "guide_conflict");
}
