import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export const revisionSchema = z
  .hash("sha1")
  .transform((sha) => sha.toLowerCase());

const reference = z.union([
  z
    .string()
    .regex(/^https:\/\//)
    .pipe(z.url({ protocol: /^https$/ }))
    .transform((value) => ({ kind: "link" as const, value })),
  z
    .string()
    .regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/)
    .transform((value) => ({ kind: "artifact" as const, value })),
]);
const datedResult = {
  revision: revisionSchema,
  date: z.iso.date(),
  reference,
};
const evidence = z.strictObject({
  ...datedResult,
  result: z.enum(["passed", "failed"]),
  channel: z.enum(["automatic", "browser", "external"]).optional(),
  provider: z.enum(["none", "controlled", "external"]),
  actual: z.string().min(1),
});
const ownerAcceptance = z.strictObject({
  ...datedResult,
  result: z.enum(["accepted", "changes-requested"]),
});
const results = z.strictObject({
  evidence: z.array(evidence).default([]),
  ownerAcceptance: z.array(ownerAcceptance).default([]),
});
const targetValue = z.string().min(1);
const scenario = z.strictObject({
  ...results.shape,
  issue: z.int().positive(),
  title: z.string().min(1),
  status: z.enum(["planned", "in-progress", "available"]),
  role: z.string().min(1),
  target: z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("route"),
      value: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*(?:#[a-zA-Z0-9_-]+)?$/),
    }),
    z.strictObject({ kind: z.literal("command"), value: targetValue }),
    z.strictObject({ kind: z.literal("mcp"), value: targetValue }),
  ]),
  steps: z.array(z.string().min(1)).min(1),
  expected: z.string().min(1),
});

export type Scenario = z.infer<typeof scenario>;

const registry = new URL(
  "../../../docs/design/feature-checks/",
  import.meta.url,
);

async function loadScenarios(): Promise<Scenario[]> {
  const files = (await readdir(registry)).filter((file) =>
    /^\d+\.json$/.test(file),
  );
  const rows = await Promise.all(
    files.map(async (file) => {
      const row = scenario.parse(
        JSON.parse(await readFile(new URL(file, registry), "utf8")),
      );
      if (file !== `${row.issue}.json`)
        throw new Error("Scenario issue does not match its filename");
      return row;
    }),
  );
  const firstCheck = 25;
  const rank = (row: Scenario) =>
    row.issue === firstCheck ? 0 : row.status === "available" ? 1 : 2;
  return rows.sort(
    (left, right) => rank(left) - rank(right) || left.issue - right.issue,
  );
}

async function addLocalResults(row: Scenario, directory: string) {
  try {
    const file = await readFile(join(directory, `${row.issue}.json`), "utf8");
    const local = results.parse(JSON.parse(file));
    return {
      row: {
        ...row,
        evidence: [...row.evidence, ...local.evidence],
        ownerAcceptance: [...row.ownerAcceptance, ...local.ownerAcceptance],
      },
      unreadable: false,
    };
  } catch (error) {
    const missing =
      error instanceof Error && "code" in error && error.code === "ENOENT";
    return { row, unreadable: !missing };
  }
}

export async function readFeatureChecks(localDirectory: string | undefined) {
  const rows = await loadScenarios();
  if (!localDirectory) return rows.map((row) => ({ row, unreadable: false }));
  return Promise.all(rows.map((row) => addLocalResults(row, localDirectory)));
}

export function forRevision<T extends { revision: string; date: string }>(
  entries: T[],
  revision: string,
) {
  const newestFirst = entries
    .toReversed()
    .sort((left, right) => right.date.localeCompare(left.date));
  return {
    current: newestFirst.filter((entry) => entry.revision === revision),
    historical: newestFirst.filter((entry) => entry.revision !== revision),
  };
}
