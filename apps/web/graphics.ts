import { readFileSync } from "node:fs";
import { z } from "zod";
import { escapeHtml as h } from "./html.js";

const graphics = z
  .record(z.string(), z.string())
  .parse(
    JSON.parse(
      readFileSync(
        new URL("./assets/design/graphics.json", import.meta.url),
        "utf8",
      ),
    ),
  );
function graphic(name: string) {
  const found = graphics[name];
  if (!found) throw new Error("Unknown graphic " + name);
  return found;
}
interface IconOptions {
  // Solid icons have no stroke in the design.
  fill?: boolean;
  cls?: string;
  style?: string;
  label?: string;
}
function svg(inner: string, size: number, options: IconOptions) {
  const cls = [options.fill ? "if" : "i", options.cls]
    .filter(Boolean)
    .join(" ");
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24"${options.style ? ` style="${options.style}"` : ""} ${options.label ? `aria-label="${h(options.label)}" role="img"` : 'aria-hidden="true"'}>${inner}</svg>`;
}
const solid = new Set(["crown", "play", "tg"]);
export function icon(name: string, size = 20, options: IconOptions = {}) {
  if (name === "profile")
    return svg(
      '<circle cx="12" cy="7" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
      size,
      options,
    );
  return svg(graphic("icon-" + name), size, {
    fill: solid.has(name),
    ...options,
  });
}
export function workIcon(name: string, size = 20, options: IconOptions = {}) {
  if (name === "list" || name === "tg") return icon(name, size, options);
  return svg(graphic("work-" + name), size, {
    fill: solid.has(name),
    ...options,
  });
}
export function artwork(name: string) {
  return graphic(name);
}
