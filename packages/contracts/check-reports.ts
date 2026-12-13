import { z } from "zod";
export const reportsPath = "/api/v1/author/checks";
export const recordForm = "/author/verification/record";
export const artifact = z
  .string()
  .regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/);
export const link = z
  .string()
  .regex(/^https:\/\//)
  .pipe(z.url({ protocol: /^https$/ }));
export const revisionSchema = z
  .hash("sha1")
  .transform((sha) => sha.toLowerCase());
export const checkRegistry = new URL(
  "../../../docs/design/feature-checks/",
  import.meta.url,
);
export function validProvider(entry: {
  channel?: string | undefined;
  provider: string;
}) {
  return entry.channel !== "external" || entry.provider === "external";
}
export const report = z
  .strictObject({
    command: z.uuid().toLowerCase(),
    issue: z.int().positive(),
    revision: revisionSchema,
    channel: z.enum(["automatic", "browser", "external", "owner"]),
    result: z.enum(["passed", "failed"]),
    provider: z.enum(["none", "controlled", "external"]),
    expected: z.string().trim().min(1).max(1000),
    actual: z.string().trim().min(1).max(1000),
    problems: z.string().trim().min(1).max(1000),
    next: z.string().trim().min(1).max(1000),
    reference: z
      .string()
      .max(512)
      .pipe(z.union([artifact, link])),
  })
  .refine(validProvider);
export const storedReports = z.array(
  z
    .strictObject({
      ...report.shape,
      command: report.shape.command.optional(),
      expected: report.shape.expected.optional(),
      problems: report.shape.problems.optional(),
      next: report.shape.next.optional(),
      date: z.iso.date(),
    })
    .refine(validProvider),
);
