import { z } from "zod";

export const readerView = z.union([
  z.literal("guest"),
  z.literal("registered"),
  z.literal("member"),
  z.uuid(),
]);
export type ReaderView = z.infer<typeof readerView>;
export const viewCookie = "author_reader_view";

export const isCourseView = (view: ReaderView) =>
  z.uuid().safeParse(view).success;
