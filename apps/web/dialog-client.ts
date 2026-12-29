/** A press outside the window closes it. A press on its own padding does not. */
export function bindDialog(dialog: HTMLDialogElement) {
  let outside = false;
  function backdrop(event: MouseEvent) {
    const box = dialog.getBoundingClientRect();
    return (
      event.target === dialog &&
      (event.clientX < box.left ||
        event.clientX > box.right ||
        event.clientY < box.top ||
        event.clientY > box.bottom)
    );
  }
  dialog.onpointerdown = (e) => {
    outside = backdrop(e);
  };
  dialog.onclick = (e) => {
    if (outside && backdrop(e)) dialog.close();
    outside = false;
  };
  dialog.onclose = () => {
    outside = false;
  };
}
