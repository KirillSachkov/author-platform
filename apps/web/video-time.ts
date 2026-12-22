export const clock = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
// A moment of a recording the way people write it: 5:10.
export const moment = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

// Marks the part being played. The list scrolls to it, the page stays where it is.
export function followCodes(
  list: HTMLElement,
  codes: { at: number; row: HTMLElement }[],
) {
  let active: HTMLElement | undefined;
  return (seconds: number) => {
    const row = codes.findLast((c) => c.at <= seconds)?.row;
    if (row === active) return;
    active?.removeAttribute("aria-current");
    row?.setAttribute("aria-current", "time");
    active = row;
    if (!row) return;
    const box = list.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    if (at.top < box.top || at.bottom > box.bottom)
      list.scrollTop += at.top - box.top - (box.height - at.height) / 2;
  };
}
