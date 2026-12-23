import { imageWidths } from "../../packages/contracts/materials.js";

const at = (url: string, width: number) => `${url}?w=${width}`;

// Only for a picture whose box is set by the styles: a browser derives the natural size of
// such a picture from `sizes`. The original stays in `src` for saving and for enlarging.
export function imageSizes(url: string, sizes: string) {
  return `src="${url}" srcset="${imageWidths.map((w) => `${at(url, w)} ${w}w`).join(", ")}" sizes="${sizes}"`;
}
// The largest copy keeps the natural width of the original up to the width of any page.
export function largestImage(url: string) {
  return at(url, imageWidths.at(-1)!);
}
