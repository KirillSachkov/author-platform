import { publicationFacts } from "../materials/index.js";
import { positions } from "../learning/index.js";
import { materialCategories } from "./adapters/database.js";
import type { PublicationFact } from "../../../../packages/contracts/learning.js";

// Callers pass only publications the reader may open.
export async function factCards(
  ids: string[],
  account?: string,
  resumeBlocks?: ReadonlyMap<string, string | null>,
) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, PublicationFact>();
  const [facts, topics] = await Promise.all([
    publicationFacts(unique),
    materialCategories(unique),
  ]);
  const stopped = account
    ? await positions(
        account,
        facts.flatMap((f) => f.recordings.map((r) => r.id)),
      )
    : new Map<string, number>();
  return new Map(
    facts.map((f): [string, PublicationFact] => {
      const block = resumeBlocks?.get(f.id);
      const recording = block
        ? f.recordings.find((r) => r.block === block)
        : (f.recordings.find((r) => stopped.get(r.id)) ?? f.recordings[0]);
      return [
        f.id,
        {
          kind: f.kinds.includes("video")
            ? "video"
            : f.kinds[0] === "file"
              ? "file"
              : "text",
          excerpt: f.excerpt,
          files: f.files,
          minutes: Math.ceil(f.words / 150),
          publishedAt: f.publishedAt?.toISOString() ?? null,
          seconds: recording?.seconds ?? null,
          position: recording ? (stopped.get(recording.id) ?? 0) : 0,
          image: f.image,
          topic: topics.get(f.id) ?? null,
        },
      ];
    }),
  );
}
