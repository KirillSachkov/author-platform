import {
  libraryFile,
  libraryFiles,
  libraryPath,
  libraryTarget,
} from "../../packages/contracts/club-library.js";
import { fileCount } from "./resource-files.js";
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
  let previousPath = "";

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
    const children = new Map<string, number>();
    for (const f of files) {
      if (!f.path.startsWith(path)) continue;
      const name = f.path.slice(path.length);
      const child = name.includes("/")
        ? name.slice(0, name.indexOf("/") + 1)
        : name;
      children.set(child, (children.get(child) ?? 0) + 1);
    }
    const sorted = [...children.keys()].sort(
      (a, b) =>
        Number(b.endsWith("/")) - Number(a.endsWith("/")) ||
        a.localeCompare(b, "en"),
    );
    const buttons = sorted.map((name) => {
      const folder = name.endsWith("/");
      const button = link(name.replace(/\/$/, ""), path + name, folder);
      if (folder) {
        const count = document.createElement("small");
        count.textContent = fileCount(children.get(name)!);
        count.setAttribute("aria-hidden", "true");
        button.setAttribute("aria-description", count.textContent);
        button.append(count);
      }
      return button;
    });
    entries.replaceChildren(...buttons);
    if (document.activeElement === status) {
      const index = sorted.findIndex((name) =>
        name.endsWith("/")
          ? previousPath.startsWith(path + name)
          : previousPath === path + name,
      );
      (buttons[index] ?? buttons[0] ?? crumbs.querySelector("button"))?.focus();
    }
  }
  function clear() {
    text.textContent = "";
    text.hidden = true;
    entries.replaceChildren();
    crumbs.replaceChildren();
  }
  async function visit(path: string, folder: boolean) {
    const current = ++generation;
    status.textContent = "Загружаем…";
    status.focus({ preventScroll: true });
    clear();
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
        if (document.activeElement === status)
          text.focus({ preventScroll: true });
      }
      previousPath = path;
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
