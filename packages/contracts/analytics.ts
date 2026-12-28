import { z } from "zod";
import { eventCursor } from "./event-feed.js";

const count = z.int().nonnegative();
export const salesReport = z.object({
  uniqueStarts: count,
  materialsDelivered: count,
  accessIssued: count,
  lessonOpens: count,
  programmeOpens: count,
  offerOpens: count,
  checkouts: count,
  refunds: count,
  repeatPayments: count,
  orders: z.array(
    z.object({
      order: z.uuid(),
      first: z.string().nullable(),
      last: z.string().nullable(),
    }),
  ),
  bySource: z.array(
    z.object({
      source: z.string(),
      uniqueStarts: count,
      offerOpens: count,
    }),
  ),
  cohorts: z.array(
    z.object({
      month: z.string(),
      buyers: count,
      active: count,
      repeatBuyers: count,
    }),
  ),
});
export const activityPage = z.object({
  events: z.array(
    z.object({
      id: z.uuid().optional(),
      version: z.literal(1).optional(),
      type: z.string(),
      occurredAt: z.iso.datetime(),
      objects: z.record(
        z.string(),
        z.union([
          z.string(),
          z.number(),
          z.array(
            z.object({
              kind: z.enum(["course", "community", "club"]),
              id: z.uuid(),
            }),
          ),
        ]),
      ),
    }),
  ),
  nextCursor: eventCursor,
});
