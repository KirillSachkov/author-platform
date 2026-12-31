import { parseDocument } from "yaml";
import { createHash } from "node:crypto";
import {
  type ClubBundle,
  type LibraryOverview,
  clubBundle,
  projectClubBundle,
} from "../../../../packages/contracts/club-library.js";

function sha256(data: string) {
  return createHash("sha256").update(data, "utf8").digest("hex");
}

export const verifiedClubBundle = clubBundle.refine(
  (bundle) =>
    bundle.components.every((c) =>
      c.files.every((file) => sha256(file.data) === file.sha256),
    ),
  "Контрольная сумма файла не совпадает",
);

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
    ...bundle,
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
    const name = doc.get("name");
    const description = doc.get("description");
    if (
      typeof name === "string" &&
      name.trim() &&
      name.length <= 160 &&
      typeof description === "string" &&
      description.trim() &&
      description.length <= 4096
    )
      return { name, description };
    return;
  } catch {
    return;
  }
}
