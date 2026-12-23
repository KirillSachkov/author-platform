// Where a reader came to a lesson from. The address keeps it, so a refresh and the
// browser history do not lose it. Only known pages of this site are accepted.
export interface LessonSource {
  route: string;
  label: string;
  guide?: { id: string; course?: string | undefined };
}
const uuid = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const filters = ["q", "topic", "state", "type", "duration", "order"];
const libraryKeys = new Set([
  ...filters,
  "filter",
  "course",
  "access",
  "pages",
]);
const courseKeys = new Set([...filters, "published", "tab", "attachment"]);
const livePage = new RegExp(`^/courses/live(?:/${uuid})?$`);
const courseLivesSource = new RegExp(
  `^/courses/${uuid}\\?published=1&tab=lives$`,
);
const liveDetail = new RegExp(`^/courses/live/${uuid}$`);
const pages: [RegExp, string][] = [
  [/^\/$/, "К главной"],
  [/^\/courses$/, "К курсам"],
  [/^\/account$/, "В кабинет"],
  [/^\/club\/navigation$/, "К навигации"],
  [new RegExp(`^/courses/${uuid}/navigation$`), "К навигации"],
  [new RegExp(`^/club/collections/${uuid}$`), "К подборке"],
  [livePage, "К эфирам"],
  [new RegExp(`^/courses/announcements(?:/${uuid})?$`), "К объявлениям"],
];
export function lessonSource(
  value: string | null,
  courseId: string | null,
): LessonSource | null {
  if (!value || value.length > 4096 || !/^\/(?![/\\])/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, "https://site.local");
  } catch {
    return null;
  }
  if (url.origin !== "https://site.local" || url.hash) return null;
  const route = url.pathname + url.search;
  const keys = [...url.searchParams.keys()];
  if (new Set(keys).size !== keys.length) return null;
  if (route === "/?tab=materials") return { route, label: "К моим материалам" };
  if (url.pathname === "/courses/library") {
    if (keys.some((key) => !libraryKeys.has(key))) return null;
    const filter = url.searchParams.get("filter");
    if (filter === "mine") return { route, label: "К моим материалам" };
    return {
      route,
      label: filter === "saved" ? "К сохранённому" : "К знаниям",
    };
  }
  if (
    courseLivesSource.test(route) &&
    (!courseId || url.pathname === "/courses/" + courseId)
  )
    return { route, label: "К эфирам курса" };
  if (liveDetail.test(url.pathname) && url.search === "?from=course")
    return { route, label: "К эфиру" };
  // The programme itself is reached by the link to the course.
  if (courseId && url.pathname === "/courses/" + courseId) {
    if (
      url.searchParams.get("tab") !== "materials" ||
      keys.some((key) => !courseKeys.has(key))
    )
      return null;
    return { route, label: "К материалам курса" };
  }
  if (
    (livePage.test(url.pathname) || url.pathname === "/club/navigation") &&
    keys.length === 1 &&
    url.searchParams.get("from") === "knowledge"
  )
    return {
      route,
      label: url.pathname === "/club/navigation" ? "К навигации" : "К эфирам",
    };
  if (keys.length) return null;
  const label = pages.find(([pattern]) => pattern.test(url.pathname))?.[1];
  return label ? { route, label } : null;
}

// Fragment requests refresh the same list. Their transport flags must not
// turn a reader's return link into a partial page.
export function listSource(url: URL, course?: string) {
  // Keep the original encoding. The browser remembers scroll positions by address.
  const source = new URL(url);
  for (const flag of ["fragment", "demoStarted"])
    if (source.searchParams.has(flag)) source.searchParams.delete(flag);
  return lessonSource(source.pathname + source.search, course ?? null);
}

const knowledgeNavigation = "/club/navigation?from=knowledge";
export function guideSource(
  guide: { id: string; title: string; kind: "navigation" | "collection" },
  course?: string,
  fromKnowledge = false,
): LessonSource {
  const route =
    guide.kind === "collection"
      ? "/club/collections/" + guide.id
      : course
        ? "/courses/" + course + "/navigation"
        : fromKnowledge
          ? knowledgeNavigation
          : "/club/navigation";
  return { route, label: guide.title, guide: { id: guide.id, course } };
}

export function lessonHref(route: string, source?: LessonSource | null) {
  if (!source) return route;
  const url = new URL(route, "https://site.local");
  if (source.guide) {
    url.searchParams.set("fromGuide", source.guide.id);
    if (source.guide.course)
      url.searchParams.set("guideCourse", source.guide.course);
    else if (source.route === knowledgeNavigation)
      url.searchParams.set("from", source.route);
  } else url.searchParams.set("from", source.route);
  return url.pathname + url.search + url.hash;
}
