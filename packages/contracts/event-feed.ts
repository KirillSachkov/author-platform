import { z } from "zod";
export const eventCursor = z
  .string()
  .refine(
    (value) =>
      /^(0|[1-9]\d{0,18})$/.test(value) &&
      BigInt(value) <= 9223372036854775807n,
  );
export const eventLimit = z.int().min(1).max(100);
export const feedPath = "/api/v1/events";
export function eventPage(query: URLSearchParams) {
  const after = query.get("after") ?? "0";
  const limit = query.get("limit") ?? "50";
  if (
    [...query.keys()].some(
      (key) =>
        !["after", "limit"].includes(key) || query.getAll(key).length > 1,
    ) ||
    !eventCursor.safeParse(after).success ||
    !/^[1-9]\d{0,2}$/.test(limit) ||
    !eventLimit.safeParse(Number(limit)).success
  )
    return null;
  return { after, limit: Number(limit) };
}

export const reportPath = feedPath + "/report";
export const contactPath = feedPath + "/contact";
export const viewsPath = feedPath + "/views";
export const eventRoutes = [feedPath, reportPath, contactPath, viewsPath];
