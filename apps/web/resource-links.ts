export function catalogueQuery(params: URLSearchParams) {
  const allowed = [
    "expanded",
    "filter",
    "q",
    "order",
    "type",
    "topic",
    "group",
    "source",
    "tips",
  ];
  const query = new URLSearchParams(
    [...params].filter(([key]) => allowed.includes(key)),
  );
  return query.size ? "?" + query.toString() : "";
}
export function legacyRepository({
  url,
  type,
}: {
  url?: string | undefined;
  type: string;
}) {
  if (!url) return false;
  return (
    type === "Репозиторий" ||
    /(^|\.)(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org)$/i.test(
      new URL(url).hostname,
    )
  );
}
