const form = document.querySelector<HTMLFormElement>("#preview-form");
const title = document.querySelector<HTMLInputElement>("#draft-title");
const text = document.querySelector<HTMLTextAreaElement>("#draft-text");
const preview = document.querySelector<HTMLElement>("#draft-preview");
const previewTitle = preview?.querySelector("h3");
const previewText = preview?.querySelector("p");

if (form && title && text && preview && previewTitle && previewText) {
  const draftKey = "mobile-prototype-draft";
  const showPreview = (heading: string, content: string) => {
    previewTitle.textContent = heading;
    previewText.textContent = content;
    preview.hidden = false;
  };
  try {
    const saved = sessionStorage.getItem(draftKey);
    sessionStorage.removeItem(draftKey);
    if (saved) {
      const draft: unknown = JSON.parse(saved);
      if (Array.isArray(draft)) {
        const [heading, content, shownHeading, shownContent] =
          draft as unknown[];
        if (typeof heading === "string" && typeof content === "string") {
          title.value = heading;
          text.value = content;
        }
        if (
          typeof shownHeading === "string" &&
          typeof shownContent === "string"
        ) {
          showPreview(shownHeading, shownContent);
        }
      }
    }
  } catch {
    // Tab storage is optional for this demonstration.
  }
  form.hidden = false;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    showPreview(title.value, text.value);
    previewTitle.tabIndex = -1;
    previewTitle.focus();
  });
  document.querySelector(".switcher")?.addEventListener("click", (event) => {
    if (
      !(event instanceof MouseEvent) ||
      !(event.target instanceof HTMLAnchorElement) ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify([
          title.value,
          text.value,
          ...(preview.hidden
            ? []
            : [previewTitle.textContent, previewText.textContent]),
        ]),
      );
    } catch {
      // Navigation remains available without tab storage.
    }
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
