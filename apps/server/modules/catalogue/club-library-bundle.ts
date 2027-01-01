import { parseDocument } from "yaml";
import { createHash } from "node:crypto";
import { webpProblem } from "./webp.js";
import {
  type ClubBundle,
  type LibraryOverview,
  clubBundle,
  libraryFiles,
  projectClubBundle,
  withoutShowcase,
} from "../../../../packages/contracts/club-library.js";

function sha256(data: string) {
  return createHash("sha256").update(data, "utf8").digest("hex");
}

export const verifiedClubBundle = clubBundle
  .refine(
    (bundle) =>
      bundle.components.every((c) =>
        c.files.every((file) => sha256(file.data) === file.sha256),
      ),
    "Контрольная сумма файла не совпадает",
  )
  .superRefine((bundle, context) => {
    bundle.showcase?.images?.forEach((image, index) => {
      const message = webpProblem(Buffer.from(image.data, "base64"), image);
      if (message)
        context.addIssue({
          code: "custom",
          path: ["showcase", "images", index],
          message,
        });
    });
  });

// activeClub comes from the current rights of the selection owner, never from a request body.
export function prepareClubDelivery(
  source: unknown,
  choice: unknown,
  activeClub: boolean,
) {
  if (activeClub !== true) return null;
  const bundle = projectClubBundle(verifiedClubBundle.parse(source), choice);
  const body = JSON.stringify(bundle);
  return { bundle, body, sha256: sha256(body) };
}

export function overview(bundle: ClubBundle): LibraryOverview {
  return {
    ...withoutShowcase(bundle),
    components: bundle.components.map(
      ({
        id,
        version,
        title,
        purpose,
        required,
        optional,
        tags,
        overview,
        instructions,
        examples,
      }) => ({
        id,
        version,
        title,
        purpose,
        required,
        optional,
        tags,
        overview,
        instructions,
        examples,
      }),
    ),
  };
}

// Only display scalar front matter. Do not resolve aliases or render the document.
export function skillInfo({ path, data }: { path: string; data: string }) {
  if (!/(^|\/)SKILL\.md$/i.test(path)) return;
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(
    data.slice(0, 16384),
  )?.[1];
  if (!header) return;
  try {
    const doc = parseDocument(header, {
      schema: "failsafe",
      logLevel: "silent",
    });
    if (doc.errors.length) return;
    return libraryFiles.shape.files.element.shape.skill.safeParse({
      name: doc.get("name"),
      description: doc.get("description"),
    }).data;
  } catch {
    return;
  }
}
