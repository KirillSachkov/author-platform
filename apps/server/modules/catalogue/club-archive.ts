import JSZip from "jszip";
import { createHash } from "node:crypto";
import { projectClubBundle } from "../../../../packages/contracts/club-library.js";
import { withoutPersonalLinks } from "../../../../packages/contracts/personal-urls.js";
import { verifiedClubBundle } from "./club-library-bundle.js";

export async function clubArchive(
  source: unknown,
  target:
    | { componentId: string }
    | { whole: true }
    | { collectionId: string }
    | { components: string[] },
) {
  const bundle = projectClubBundle(
    verifiedClubBundle.parse(source),
    "componentId" in target
      ? { components: [target.componentId] }
      : "collectionId" in target
        ? { collectionId: target.collectionId }
        : "components" in target
          ? { components: target.components }
          : { whole: true },
  );
  const zip = new JSZip();
  const sums: string[] = [];
  function add(path: string, text: string) {
    sums.push(createHash("sha256").update(text).digest("hex") + "  " + path);
    zip.file(path, text, { createFolders: false });
  }
  add("bundle.json", JSON.stringify(bundle));
  // Only the reading order changes. The manifest keeps its canonical order.
  const root =
    "componentId" in target
      ? bundle.components.find((c) => c.id === target.componentId)
      : undefined;
  const object = "collectionId" in target ? bundle.collections![0]! : bundle;
  const readme = root
    ? []
    : [object.title + " · " + bundle.version, object.purpose].map(
        withoutPersonalLinks,
      );
  function describe(c: (typeof bundle.components)[number]) {
    const { setup, explain, adapt, diagnose, update } = c.instructions;
    if (readme.length) readme.push("");
    readme.push(
      ...[
        c.title + " · " + c.id + " · " + c.version,
        c.purpose,
        "Поручение для агента",
        setup,
        "Как устроено",
        explain,
        "Адаптация",
        adapt,
        "Диагностика",
        diagnose,
        "Обновление",
        update,
        "Критерии результата",
        ...c.examples,
        "Файлы",
      ].map(withoutPersonalLinks),
    );
    for (const f of c.files) {
      readme.push("files/" + f.path);
      add("files/" + f.path, f.data);
    }
  }
  if (root) {
    describe(root);
    if (bundle.components.length > 1)
      readme.push("", "Обязательные зависимости");
  }
  for (const c of bundle.components) if (c !== root) describe(c);
  readme.push(
    "",
    "Файлы находятся в папке files. Проверь их перед использованием по SHA256SUMS. Состав и версии указаны в bundle.json.",
  );
  add("README.txt", readme.join("\n") + "\n");
  zip.file("SHA256SUMS", sums.join("\n") + "\n");
  return zip.generateAsync({ type: "uint8array" });
}
