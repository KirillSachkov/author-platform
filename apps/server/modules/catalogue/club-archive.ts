import JSZip from "jszip";
import { createHash } from "node:crypto";
import { projectClubBundle } from "../../../../packages/contracts/club-library.js";
import { verifiedClubBundle } from "./club-library-bundle.js";

export async function clubArchive(
  source: unknown,
  target: { componentId: string } | { whole: true },
) {
  const bundle = projectClubBundle(
    verifiedClubBundle.parse(source),
    "componentId" in target ? { components: [target.componentId] } : target,
  );
  const zip = new JSZip();
  const sums: string[] = [];
  function add(path: string, text: string) {
    sums.push(createHash("sha256").update(text).digest("hex") + "  " + path);
    zip.file(path, text, { createFolders: false });
  }
  add("bundle.json", JSON.stringify(bundle));
  const readme = [
    bundle.title + " · " + bundle.version,
    bundle.purpose,
    "Файлы находятся в папке files. Проверь их перед использованием по SHA256SUMS. Состав и версии указаны в bundle.json.",
  ];
  for (const c of bundle.components) {
    const { setup, explain, adapt, diagnose, update } = c.instructions;
    readme.push(
      "",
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
    );
    for (const f of c.files) {
      readme.push("files/" + f.path);
      add("files/" + f.path, f.data);
    }
  }
  add("README.txt", readme.join("\n") + "\n");
  zip.file("SHA256SUMS", sums.join("\n") + "\n");
  return zip.generateAsync({ type: "uint8array" });
}
