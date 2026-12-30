import { deliveredFiles } from "./delivered-files.js";
import { placements } from "../../../../packages/contracts/programmes.js";
import {
  libraryView,
  type KnowledgeCard,
} from "../../../../packages/contracts/learning.js";
import { publishedLessonSummaries } from "../materials/index.js";
import {
  funnelPublications,
  renewableSources,
  funnelEntryUrl,
  liveSessions,
} from "../funnels/index.js";
import { bookmarks, courseHistory } from "../learning/index.js";
import { factCards } from "./cards.js";
import { lessonAccess } from "../access/index.js";
import {
  materialCategories,
  publishedProgrammes,
} from "./adapters/database.js";

function placementsByMaterial(
  programmes: Awaited<ReturnType<typeof publishedProgrammes>>,
  allowed: (id: string) => boolean,
) {
  const coursesByMaterial = new Map<string, KnowledgeCard["courses"]>();
  for (const course of programmes) {
    if (!allowed(course.id)) continue;
    const ids = new Set(
      placements(course.published ?? []).map((item) => item.materialId),
    );
    for (const id of ids) {
      const courses = coursesByMaterial.get(id) ?? [];
      courses.push({ id: course.id, title: course.title });
      coursesByMaterial.set(id, courses);
    }
  }
  return coursesByMaterial;
}

// Author catalogues depend only on publications and session assignments.
// Personal bookmarks, history, grants and playback positions are reader state.
export async function authorLibrary(accountId: string) {
  const [publications, programmes, sessions] = await Promise.all([
    publishedLessonSummaries(),
    publishedProgrammes(),
    liveSessions({ accountId, role: "author" }),
  ]);
  const courses = placementsByMaterial(programmes, () => true);
  const recordings = new Set(sessions.items.flatMap((s) => s.materials));
  const facts = await factCards(publications.map((p) => p.id));
  const cards = publications.map(({ id, title, open }) => ({
    id,
    title,
    open,
    courses: courses.get(id) ?? [],
    live: recordings.has(id),
    fact: facts.get(id),
  }));
  cards.sort(
    (a, b) => a.title.localeCompare(b.title, "ru") || a.id.localeCompare(b.id),
  );
  return libraryView.parse({ author: true, cards });
}

// A publication stays marked as new for five days, until it is opened.
const freshFor = 5 * 24 * 3600 * 1000;
export function freshPublication(at?: string | null) {
  return !!at && Date.parse(at) > Date.now() - freshFor;
}
export async function knowledge(
  account: { accountId: string; role: "author" | "buyer" },
  params: URLSearchParams,
) {
  const [publications, programmes, access, savedRows, handouts] =
    await Promise.all([
      publishedLessonSummaries(),
      publishedProgrammes(),
      lessonAccess(account),
      bookmarks(account.accountId),
      funnelPublications(),
    ]);
  const savedById = new Map(
    savedRows.map((row) => [row.material_id, row.saved_at]),
  );
  const coursesByMaterial = placementsByMaterial(programmes, (id) =>
    access.allowsCourse(id),
  );
  const renewals = await renewableSources(
    access.received.filter((g) => g.renewable).map((g) => g.source),
  );
  const search = (params.get("q") ?? "").trim().toLocaleLowerCase("ru");
  const filter = params.get("filter");
  const readable: string[] = [];
  const cards: KnowledgeCard[] = [];
  for (const publication of publications) {
    const { id, title, open } = publication;
    const courses = coursesByMaterial.get(id) ?? [];
    const course = courses[0];
    const allowed = access.allows(
      "published",
      open,
      courses.map((c) => c.id),
      id,
    );
    const grants = access.received.filter((row) => row.material_id === id);
    const savedAt = savedById.get(id);
    if (!allowed && !grants.length) continue;
    readable.push(id);
    if (
      (filter === "saved" && !savedAt) ||
      (filter === "received" && !grants.length) ||
      (filter === "mine" && !savedAt && !grants.length)
    )
      continue;
    if (
      search &&
      ![title, ...courses.map((c) => c.title)].some((text) =>
        text.toLocaleLowerCase("ru").includes(search),
      )
    )
      continue;
    const latest = Math.max(
      savedAt?.valueOf() ?? 0,
      grants[0]?.received_at.valueOf() ?? 0,
    );
    if (filter === "recent" && !latest) continue;
    const received = grants
      .filter(
        (grant, i) => grants.findIndex((g) => g.source === grant.source) === i,
      )
      .map((grant) => ({
        source: grant.source,
        expires: grant.expires_at?.toISOString() ?? null,
        active: grant.active,
        renewable: grant.renewable && renewals.has(grant.source),
      }));
    const retry = received.find((g) => g.renewable);
    cards.push({
      id,
      title,
      open,
      received,
      funnel: handouts.has(id),
      saved: Boolean(savedAt),
      courses,
      course: course?.title ?? null,
      route: allowed
        ? course
          ? `/courses/${course.id}/lessons/${id}`
          : `/lessons/${id}`
        : null,
      repeat: !allowed && retry ? funnelEntryUrl(retry.source) : null,
      recent: latest ? new Date(latest).toISOString() : null,
      club: access.clubMaterials.has(id) || access.clubRecordings.has(id),
      live: access.recordings.has(id),
      fresh: false,
    });
  }
  const facts = await factCards(
    cards.filter((card) => card.route).map((card) => card.id),
    account.accountId,
  );
  const history = await courseHistory(account.accountId, {
    courses: [],
    materials: cards.map((card) => card.id),
  });
  const opened = new Set(history.lessons.map((row) => row.material));
  for (const card of cards) {
    card.fact = facts.get(card.id);
    card.fresh =
      !opened.has(card.id) && freshPublication(card.fact?.publishedAt);
  }
  const files =
    filter === "recent" ? await deliveredFiles(access.receipts, false) : [];
  const items = [
    ...cards,
    ...files.map(({ id, title, source, recent }) => ({
      file: true as const,
      id,
      title,
      source,
      recent,
    })),
  ];
  items.sort(
    (a, b) =>
      (b.recent ?? "").localeCompare(a.recent ?? "") ||
      a.title.localeCompare(b.title, "ru") ||
      a.id.localeCompare(b.id),
  );
  const topics = [...new Set((await materialCategories(readable)).values())];
  return {
    cards: filter === "recent" ? items.slice(0, 4) : items,
    topics: topics.sort((a, b) => a.localeCompare(b, "ru")),
    programmes: programmes
      .filter((c) => access.allowsCourse(c.id))
      .map(({ id, title }) => ({ id, title })),
  };
}
