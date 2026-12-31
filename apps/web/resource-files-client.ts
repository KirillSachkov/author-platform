import {
  libraryFile,
  libraryFiles,
  libraryPath,
  libraryTarget,
} from "../../packages/contracts/club-library.js";
import { libraryFailure } from "./club-library-view.js";

export function mountFiles(root: HTMLElement) {
  const target = libraryTarget.parse(
    JSON.parse(root.closest<HTMLElement>("[data-target]")!.dataset.target!),
  );
  const crumbs = root.querySelector("nav")!;
  const entries = root.querySelector<HTMLElement>(".rs-entries")!;
  const text = root.querySelector("pre")!;
  const status = root.querySelector<HTMLElement>('[role="status"]')!;
  let files = libraryFiles.shape.files.parse(JSON.parse(root.dataset.files!));
  root.removeAttribute("data-files");
  let generation = 0;

  function link(label: string, path: string, folder: boolean) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.className = folder ? "rs-folder" : "rs-file";
    button.onclick = () =>
      visit(path, folder).catch(() => {
        status.textContent = "Не удалось открыть файл.";
      });
    return button;
  }
  function showPath(path: string) {
    const parts = path.split("/").filter(Boolean);
    crumbs.replaceChildren(link("Файлы", "", true));
    for (const [i, name] of parts.entries()) {
      crumbs.append(
        " / ",
        i === parts.length - 1
          ? name
          : link(name, parts.slice(0, i + 1).join("/") + "/", true),
      );
    }
  }
  function showFolder(path: string) {
    showPath(path);
    const children = new Set<string>();
    for (const f of files) {
      if (!f.path.startsWith(path)) continue;
      const name = f.path.slice(path.length);
      children.add(
        name.includes("/") ? name.slice(0, name.indexOf("/") + 1) : name,
      );
    }
    const sorted = [...children].sort(
      (a, b) =>
        Number(b.endsWith("/")) - Number(a.endsWith("/")) ||
        a.localeCompare(b, "en"),
    );
    entries.replaceChildren(
      ...sorted.map((name) =>
        link(name.replace(/\/$/, ""), path + name, name.endsWith("/")),
      ),
    );
  }
  function clear() {
    text.textContent = "";
    text.hidden = true;
    entries.replaceChildren();
    crumbs.replaceChildren();
  }
  async function visit(path: string, folder: boolean) {
    const current = ++generation;
    clear();
    status.textContent = "Загружаем…";
    try {
      const response = await fetch(
        libraryPath + (folder ? "/files" : "/file"),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(folder ? target : { target, path }),
          redirect: "error",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        if (current === generation)
          status.textContent = libraryFailure(response.status);
        return;
      }
      const result: unknown = await response.json();
      if (current !== generation) return;
      if (folder) {
        files = libraryFiles.parse(result).files;
        showFolder(path);
      } else {
        const file = libraryFile.parse(result);
        if (
          file.path !== path ||
          file.sha256 !== files.find((f) => f.path === path)?.sha256
        )
          throw new Error();
        showPath(path);
        text.textContent = file.data;
        text.hidden = false;
        text.focus({ preventScroll: true });
      }
      status.textContent = "";
    } catch {
      if (current === generation)
        status.textContent = "Не удалось открыть. Обнови страницу.";
    }
  }
  showFolder("");
  window.addEventListener("pagehide", () => {
    generation++;
    clear();
  });
}
