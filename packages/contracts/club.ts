import { z } from "zod";
const item = z.object({
  kind: z.enum(["course", "material"]),
  id: z.uuid(),
  title: z.string(),
  state: z.enum(["included", "archived", "available"]),
});
export const selectionCommand = item
  .pick({ kind: true, id: true })
  .extend({ action: z.enum(["include", "archive"]) })
  .strict();
export const clubView = z.object({
  author: z.boolean(),
  expires: z.string().nullable(),
  items: z.array(item),
});
