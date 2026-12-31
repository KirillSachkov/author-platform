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
