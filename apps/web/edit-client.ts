// Interface behaviour shared by the pages of the author's mode.
export {};
function panel(id: string, open?: boolean) {
  const target = document.getElementById(id);
  if (!target) return;
  target.hidden = open === undefined ? !target.hidden : !open;
  for (const button of document.querySelectorAll(`[data-toggle="${id}"]`))
    button.setAttribute("aria-expanded", String(!target.hidden));
  if (!target.hidden)
    target
      .querySelector<HTMLElement>("textarea,input:not([type=hidden]),button")
      ?.focus();
}
const closeTime = 190;
function close(dialog: HTMLDialogElement) {
  if (dialog.classList.contains("out")) return;
  dialog.classList.add("out");
  window.setTimeout(() => {
    dialog.classList.remove("out");
    dialog.close();
  }, closeTime);
}
document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  for (const menu of document.querySelectorAll<HTMLDetailsElement>(
    "details.menu[open]",
  ))
    if (!menu.contains(target)) menu.open = false;
  const toggle = target.closest<HTMLElement>("[data-toggle]");
  if (toggle?.dataset.toggle) panel(toggle.dataset.toggle);
  const opener = target.closest<HTMLElement>("[data-open-dialog]");
  if (opener?.dataset.openDialog) {
    const dialog = document.getElementById(opener.dataset.openDialog);
    if (dialog instanceof HTMLDialogElement) {
      for (const destination of dialog.querySelectorAll<
        HTMLSelectElement | HTMLInputElement
      >('[name="destination"]'))
        destination.value = opener.dataset.destination ?? "root";
      dialog.showModal();
    }
  }
  const open = target.closest<HTMLDialogElement>("dialog[open]");
  if (open && (target === open || target.closest("[data-close-dialog]")))
    close(open);
  const block = target.closest<HTMLElement>("[data-edit-block]");
  if (
    block?.dataset.editBlock &&
    !target.closest("a,button,summary") &&
    !getSelection()?.toString()
  )
    panel(block.dataset.editBlock);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape")
    for (const menu of document.querySelectorAll<HTMLDetailsElement>(
      "details.menu[open]",
    )) {
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
});
for (const dialog of document.querySelectorAll("dialog"))
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close(dialog);
  });
// A name shows its save button once it differs from the saved one.
// It is compared at once too: the author may type before this script arrives.
for (const name of document.querySelectorAll<
  HTMLInputElement | HTMLTextAreaElement
>("[data-dirty]")) {
  const save = name
    .closest("form")
    ?.querySelector<HTMLElement>("[data-when-dirty]");
  const compare = () => {
    if (save) save.hidden = name.value === name.defaultValue;
  };
  name.addEventListener("input", compare);
  compare();
}
// The name of a page wraps like its heading and stays one line of text.
for (const name of document.querySelectorAll<HTMLTextAreaElement>(
  "h1 textarea",
)) {
  const fit = () => {
    if (name.parentElement) name.parentElement.dataset.value = name.value;
  };
  name.addEventListener("input", fit);
  fit();
  name.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    name.form?.requestSubmit();
  });
}
// A message leaves the screen once there was time to read it.
const status = document.querySelector<HTMLElement>(".estat");
if (status) {
  let timer = 0;
  new MutationObserver(() => {
    window.clearTimeout(timer);
    if (status.textContent)
      timer = window.setTimeout(() => {
        status.textContent = "";
      }, 8000);
  }).observe(status, { childList: true, characterData: true, subtree: true });
}

const editModes =
  document.querySelectorAll<HTMLButtonElement>("[data-edit-mode]");
const editPanel = document.querySelector<HTMLElement>("[data-edit-panel]");
const previewPanel = document.querySelector<HTMLElement>(
  "[data-preview-panel]",
);
if (editPanel && previewPanel)
  for (const button of editModes)
    button.addEventListener("click", () => {
      const preview = button.dataset.editMode === "preview";
      editPanel.hidden = preview;
      previewPanel.hidden = !preview;
      for (const mode of editModes) {
        const active = mode === button;
        mode.classList.toggle("on", active);
        mode.setAttribute("aria-pressed", String(active));
      }
      for (const action of document.querySelectorAll<HTMLElement>(
        "[data-edit-action]",
      ))
        action.hidden = preview;
      if (preview) previewPanel.dispatchEvent(new Event("editor-preview"));
    });
