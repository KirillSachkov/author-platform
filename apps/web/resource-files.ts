import type { libraryFiles } from "../../packages/contracts/club-library.js";
import { escapeHtml as h } from "./html.js";

type FileList = ReturnType<typeof libraryFiles.parse>["files"];

// The browser receives names and digests, never the contents of unopened files.
export function fileBrowser(files: FileList) {
  return `<section class="rs-files" aria-label="Файлы" data-files="${h(JSON.stringify(files))}">
  <nav aria-label="Путь к файлу"></nav><div class="rs-entries"></div>
  <pre hidden tabindex="0" class="mono"></pre>
  <p role="status"></p></section>`;
}
