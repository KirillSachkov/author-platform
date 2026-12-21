// Where a reader came to a lesson from. The address keeps it, so a refresh and the
// browser history do not lose it. Only known pages of this site are accepted.
export interface LessonSource {
  route: string;
  label: string;
}
const uuid = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const libraryKeys = new Set([
  "q",
  "filter",
  "topic",
  "tools",
  "state",
  "type",
  "course",
  "access",
  "order",
  "pages",
]);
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
    const tab = url.searchParams.get("tab");
    if (
      tab !== "materials" ||
      keys.some(
        (key) =>
          ![
            "published",
            "tab",
            "q",
            "topic",
            "type",
            "state",
            "duration",
            "attachment",
            "order",
            "tools",
          ].includes(key),
      )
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
