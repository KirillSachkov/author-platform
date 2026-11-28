const form = document.querySelector<HTMLFormElement>("#preview-form");
const title = document.querySelector<HTMLInputElement>("#draft-title");
const text = document.querySelector<HTMLTextAreaElement>("#draft-text");
const preview = document.querySelector<HTMLElement>("#draft-preview");
const previewTitle = preview?.querySelector("h3");
const previewText = preview?.querySelector("p");

if (form && title && text && preview && previewTitle && previewText) {
  form.hidden = false;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    previewTitle.textContent = title.value;
    previewText.textContent = text.value;
    preview.hidden = false;
    previewTitle.tabIndex = -1;
    previewTitle.focus();
  });
}

document.addEventListener("keydown", (event) => {
  const active = document.activeElement;
  if (
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    (active instanceof HTMLElement &&
      (active.isContentEditable || active.matches("input, textarea, select")))
  ) {
    return;
  }
  const direction = { ArrowLeft: "prev", ArrowRight: "next" };
  const rel = direction[event.key as keyof typeof direction];
  if (!rel) return;
  const link = document.querySelector<HTMLAnchorElement>(
    `.switcher a[rel="${rel}"]`,
  );
  if (link) {
    event.preventDefault();
    link.click();
  }
});

export {};
