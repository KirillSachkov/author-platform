export function catalogueQuery(params: URLSearchParams) {
  // «group» is the former name of a kind in the links that were kept.
  const allowed = [
    "expanded",
    "filter",
    "group",
    "kind",
    "q",
    "source",
    "type",
    "topic",
    "tips",
    "order",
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
