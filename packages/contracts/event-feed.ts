export const feedPath = "/api/v1/events";
export function eventPage(query: URLSearchParams) {
  const after = query.get("after") ?? "0";
  const limit = query.get("limit") ?? "50";
  if (
    [...query.keys()].some(
      (key) =>
        !["after", "limit"].includes(key) || query.getAll(key).length > 1,
    ) ||
    !/^(0|[1-9]\d{0,18})$/.test(after) ||
    BigInt(after) > 9223372036854775807n ||
    !/^[1-9]\d{0,2}$/.test(limit) ||
    Number(limit) > 100
  )
    return null;
  return { after, limit: Number(limit) };
}

export const reportPath = feedPath + "/report";
export const contactPath = feedPath + "/contact";
export const viewsPath = feedPath + "/views";
export const eventRoutes = [feedPath, reportPath, contactPath, viewsPath];
