// Plain HTTP pages have no clipboard of their own; a selected text can still be copied.
function copySelected(text: string) {
  const area = document.createElement("textarea");
  area.value = text;
  area.readOnly = true;
  area.style.position = "fixed";
  area.style.opacity = "0";
  area.style.fontSize = "16px";
  // Everything outside an open modal window is out of reach of the selection.
  (document.querySelector("dialog:modal") ?? document.body).append(area);
  area.focus({ preventScroll: true });
  area.select();
  area.setSelectionRange(0, text.length);
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
/** Whether the text is in the clipboard. A refusal leaves the caller to show it for copying by hand. */
export async function copyText(text: string, current = () => true) {
  if (!window.isSecureContext) return copySelected(text);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Permission prompts may outlive the choice that was submitted.
    return current() && copySelected(text);
  }
}
