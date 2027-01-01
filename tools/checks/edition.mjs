// Check a library edition before it is handed over or uploaded.
// npm run edition -- path/to/edition.json
import { readFileSync } from "node:fs";
import {
  clubBundleBytes,
  projectClubBundle,
  systemChoice,
  withoutShowcase,
} from "../../dist/packages/contracts/club-library.js";
import { showcaseBytes } from "../../dist/packages/contracts/showcase.js";
import {
  overview,
  verifiedClubBundle,
} from "../../dist/apps/server/modules/catalogue/club-library-bundle.js";
import { personalData } from "../../dist/apps/server/modules/catalogue/edition-privacy.js";

const size = (value) => Buffer.byteLength(JSON.stringify(value) ?? "");
const share = (value, limit) =>
  `${Math.ceil(size(value) / 1024)} из ${limit / 1024} КиБ`;

/** The value that broke a rule stays out of the output: it may be private. */
function place(path, source) {
  let value = source;
  return path
    .map((key) => {
      value = value?.[key];
      const name = typeof value?.id === "string" ? value.id : key;
      return typeof key === "number" ? `[${name}]` : `.${key}`;
    })
    .join("")
    .replace(/^\./, "");
}

const [path, ...extra] = process.argv.slice(2);
if (!path || extra.length) {
  console.error("Укажи один файл издания: npm run edition -- edition.json");
  process.exit(2);
}
let source;
try {
  source = JSON.parse(readFileSync(path, "utf8"));
} catch {
  console.error("Файл не читается как JSON.");
  process.exit(2);
}
const result = verifiedClubBundle.safeParse(source);
if (!result.success) {
  console.error("Издание не подходит под формат.");
  for (const issue of result.error.issues)
    console.error(
      `– ${place(issue.path, source) || "издание"}: ${issue.message}`,
    );
  process.exit(1);
}
const edition = result.data;
const findings = personalData(edition);
if (findings.length) {
  console.error("В издании есть личные данные.");
  for (const { place, kind } of findings) console.error(`– ${place}: ${kind}`);
  process.exit(1);
}
const { showcase, components, collections } = edition;
console.log(`${edition.id} ${edition.version} подходит.`);
console.log(
  `Компоненты ${components.length} из 64, файлы ${components.flatMap((c) => c.files).length} из 256.`,
);
console.log(`Выдача ${share(withoutShowcase(edition), clubBundleBytes)}.`);
if (!showcase) {
  console.log("Витрины нет, издание показывается в прежнем виде.");
  process.exit(0);
}
console.log(`Витрина ${share(showcase, showcaseBytes)}.`);
const kinds = Map.groupBy(showcase.entries, (e) => e.kind);
console.log(
  [...kinds].map(([kind, list]) => `${kind} ${list.length}`).join(", "),
);
console.log(`Снятые адреса – ${showcase.retired?.length ?? 0}.`);
const system = kinds.get("system")?.[0];
if (system)
  for (const { collectionId } of system.parts) {
    const { title } = collections.find((c) => c.id === collectionId);
    const chosen = projectClubBundle(
      edition,
      systemChoice(edition, [collectionId]),
    );
    console.log(
      `Часть «${title}» с зависимостями – ${overview(chosen)
        .components.map((c) => c.id)
        .join(", ")}`,
    );
  }
