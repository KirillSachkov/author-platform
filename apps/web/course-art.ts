import { artwork } from "./graphics.js";

// Covers fill any frame from the middle, where the drawing is.
export const cover = (name: string) =>
  artwork("cover-" + name).replace(
    "<svg ",
    '<svg preserveAspectRatio="xMidYMid slice" ',
  );
export function ring(pct: number, inner: string) {
  return `<span class="ring" role="img" aria-label="Пройдено ${pct}%"><svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17"/>${pct ? `<circle class="ring-arc" cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="${pct} 100"/>` : ""}</svg><span>${inner}</span></span>`;
}
