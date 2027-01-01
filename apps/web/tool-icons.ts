import { glyphs, type tones } from "../../packages/contracts/showcase.js";

// The drawings of the section. The form says what a thing is: a person and a
// performer are round, everything one can install is a tile.
type Glyph = (typeof glyphs)[number];
type Tone = (typeof tones)[number];
const ink = "var(--k)";
const light = "#fffefb";
const strong = "var(--h)";
const soft = "var(--m)";
const fill = (d: string, color = light) => `<path d="${d}" fill="${color}"/>`;
const stroke = (d: string, color?: string) =>
  `<path d="${d}"${color ? ` stroke="${color}"` : ""}/>`;
const dot = (x: number, y: number, r: number, color = light) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
const box = (
  x: number,
  y: number,
  width: number,
  height: number,
  color = light,
  rx = 1.5,
) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" fill="${color}"/>`;
const flame =
  "M12 2.5c.8 4.200 6 6 6 11.500a6 6 0 0 1-12 0c0-2.600 1.200-4.200 2.600-5.300.2 1.700.8 2.600 1.800 3.100C10 8.500 10.300 5.200 12 2.500z";

const drawn: Partial<Record<Glyph, string>> = {
  signpost:
    stroke("M12 2.5V21.5M8.5 21.5h7") +
    fill("M12 4.5h6l3 2.7-3 2.8h-6z", strong) +
    fill("M12 11.5H6l-3 2.7L6 17h6z"),
  chats:
    fill("M2.5 4h12v8.5H8L5 15.5v-3H2.5z") +
    fill("M10 9.5h11.5V18H19v3l-3-3h-6z", strong),
  "mail-check":
    box(2.5, 5, 17, 13) +
    stroke("M2.5 7l8.5 6 8.5-6") +
    dot(18, 17.5, 4.3, strong) +
    stroke("M16.1 17.6l1.4 1.4 2.4-2.8", light),
  gauge:
    fill("M2.5 18a9.500 9.500 0 0 1 19 0z") +
    fill("M12 8.500A9.500 9.500 0 0 1 21.500 18H17a5 5 0 0 0-5-5z", strong) +
    stroke("M12 18l-3.5-5") +
    dot(12, 18, 1.3, ink),
  sliders:
    stroke("M5 3v18M12 3v18M19 3v18") +
    dot(5, 15, 2.7, strong) +
    dot(12, 8, 2.7) +
    dot(19, 14, 2.7, soft),
  pencil:
    fill("M4 19.5l1.2-5L16 3.7l4 4L9.200 18.5z", strong) +
    fill("M4 19.5l1.2-5 4 4z") +
    stroke("M13.5 6.200l4 4M13 21h8"),
  book:
    fill(
      "M12 6.200C9.300 4.300 6 4 2.500 4.800v14C6 18 9.300 18.400 12 20.500c2.700-2.100 6-2.500 9.500-1.700v-14C18 4 14.700 4.300 12 6.200z",
    ) +
    stroke("M12 6.200v14.300") +
    fill("M15.200 4.900v7l1.700-1.500 1.700 1.500V4.500z", strong),
  clipboard:
    box(4, 4, 16, 17.5) +
    box(8.5, 2.5, 7, 3.5, strong, 1) +
    stroke(
      "M7.5 11l1.300 1.300 2.200-2.600M14 11.200h3M7.500 16.300l1.300 1.300 2.200-2.600M14 16.500h3",
    ),
  chevrons:
    fill("M2.5 5.500h5l4.500 6.500-4.500 6.500h-5L7 12z", strong) +
    fill("M12 5.500h5l4.500 6.500-4.500 6.500h-5l4.500-6.500z"),
  ticket:
    fill(
      "M2.5 6h19v3.700a2.400 2.400 0 0 0 0 4.600V18h-19v-3.700a2.400 2.400 0 0 0 0-4.600z",
    ) +
    stroke("M8.5 6v1.500M8.500 11.200v1.600M8.500 16.500V18") +
    stroke("M12.3 10.300h5.200M12.300 13.700h3.200", strong),
  map:
    fill("M2.5 5.500l6.300-2 6.400 2 6.300-2v15l-6.300 2-6.400-2-6.300 2z") +
    stroke("M8.8 3.500v15M15.200 5.500v15") +
    stroke("M5 14.500l3-3 4 2 5.500-5", strong) +
    dot(17.7, 8.3, 1.4, strong),
  code:
    stroke("M7.5 6.500L2.500 12l5 5.500M16.500 6.500l5 5.500-5 5.500") +
    stroke("M13.7 4.500l-3.400 15", strong),
  layers:
    fill("M2.5 16l9.500 5 9.500-5-3-1.600L12 18l-6.500-3.600z") +
    fill("M2.5 12l9.500 5 9.500-5-3-1.600L12 14l-6.500-3.600z", soft) +
    fill("M12 3l9.500 5-9.500 5-9.500-5z", strong),
  flask:
    fill(
      "M9.5 3v6.300L3.800 18.600A1.900 1.900 0 0 0 5.400 21.500h13.200a1.900 1.900 0 0 0 1.600-2.900L14.500 9.300V3z",
    ) +
    fill(
      "M6.7 14h10.600l2.900 4.600a1.900 1.900 0 0 1-1.600 2.900H5.400a1.900 1.900 0 0 1-1.600-2.900z",
      strong,
    ) +
    stroke("M8 3h8") +
    dot(11, 17.8, 0.9),
  branch:
    stroke(
      "M6 8v8M18 16v-5.500A4.500 4.500 0 0 0 13.500 6H11M13.500 3L10.700 6l2.800 3",
    ) +
    dot(6, 5.5, 2.6) +
    dot(6, 18.5, 2.6, soft) +
    dot(18, 18.5, 2.6, strong),
  "code-search":
    `<path d="M16.500 16.500l4.500 4.500" stroke-width="4"/>` +
    dot(10, 10, 7.5) +
    stroke(
      "M8.2 7.500L5.800 10l2.400 2.500M11.800 7.500l2.400 2.500-2.400 2.500",
      strong,
    ),
  "window-check":
    box(2.5, 3.5, 19, 17, light, 2.2) +
    fill(
      "M2.5 8V5.700a2.200 2.200 0 0 1 2.200-2.200h14.600a2.200 2.200 0 0 1 2.200 2.200V8z",
      strong,
    ) +
    stroke("M8 14l2.800 2.700 5.200-5.500"),
  bug:
    stroke(
      "M7 11.500L3.500 9M6.700 15H2.500M7.300 18.200L4 21M17 11.500L20.500 9M17.300 15h4.200M16.700 18.200L20 21M9.500 5L8 2.500M14.500 5L16 2.500",
    ) +
    fill("M8.5 9a3.500 3.500 0 0 1 7 0z") +
    fill("M6.8 9h10.400v6.300a5.200 5.200 0 0 1-10.400 0z", strong) +
    stroke("M12 9v11.500"),
  quotes:
    fill(
      "M2.8 18.500v-6c0-4 2-6.500 6-7.500v3.200c-1.700.6-2.500 1.700-2.500 3.300h3.500v7z",
      strong,
    ) +
    fill(
      "M13.3 18.500v-6c0-4 2-6.500 6-7.500v3.200c-1.700.6-2.500 1.700-2.500 3.300h3.500v7z",
    ),
  plug:
    stroke("M8.5 2.500V8M15.500 2.500V8M12 18v3.500") +
    fill("M5 8h14v3.500a7 7 0 0 1-14 0z", strong),
  frame:
    `<rect x="2.5" y="3" width="17" height="14" rx="2" fill="${light}" stroke-dasharray="3 2.700"/>` +
    fill("M11 9.500l10 4-4.300 1.700L15 19.500z", strong),
  history:
    dot(12.5, 12.5, 8.5) +
    stroke("M12.5 7.800v5l3.300 2") +
    fill("M2.3 4.500l6.200.5-4 5z", strong),
  flame:
    fill(flame, strong) +
    fill(
      "M12 13c.5 1.700 2.300 2.300 2.300 4.300a2.300 2.300 0 0 1-4.600 0c0-1.700 1.500-2.400 2.300-4.300z",
      soft,
    ),
  "page-flame":
    fill("M3 3h9l3.500 3.500V21H3z") +
    stroke("M6 8h4M6 11.500h3.500") +
    `<g transform="translate(8.300 7.200) scale(.63)" stroke-width="2.900">${fill(flame, strong)}</g>`,
  letters:
    fill("M2.5 4h19v13H12l-4.500 4.500V17h-5z") +
    stroke("M7 13.500l2.500-6 2.500 6M7.900 11.600h3.200") +
    `<circle cx="15.600" cy="11.800" r="1.700" fill="none" stroke="${strong}"/>` +
    stroke("M17.400 9.800v3.700", strong),
  blocks:
    box(2.5, 12.5, 9, 8.5, strong) +
    box(12.5, 12.5, 9, 8.5) +
    box(7.5, 3, 9, 8.5, soft),
  columns:
    fill("M2.5 9L12 3l9.500 6z", strong) +
    stroke("M5.5 12v6M10 12v6M14 12v6M18.500 12v6") +
    box(2.5, 18.5, 19, 2.8, light, 0.8),
  shield: stroke(
    "M12 3l7 2.800v5.400c0 4.500-3 7.800-7 9.800-4-2-7-5.300-7-9.800V5.800zM9 11.800l2.200 2.200 4-4.300",
  ),
  shelf: stroke(
    "M4.5 4.500h4v15h-4zM8.500 4.500h4v15h-4zM13.600 5.600l3.700-1 3.700 14-3.700 1z",
  ),
  checklist: stroke(
    "M3.5 6.200l1.600 1.600L8 4.900M3.500 12.700l1.600 1.600L8 11.400M3.500 19.200l1.600 1.600L8 17.900M11.500 6.500h9M11.500 13h9M11.500 19.500h9",
  ),
  "open-book": stroke(
    "M12 6.500C10 5 7 4.500 3.500 4.800v13.400c3.500-.3 6.500.2 8.500 1.700 2-1.500 5-2 8.500-1.700V4.800C17 4.500 14 5 12 6.500zM12 6.500v13.400",
  ),
  tree: stroke(
    "M9 3.500h6v5H9zM3 15.500h5v5H3zM9.500 15.500h5v5h-5zM16 15.500h5v5h-5zM12 8.500v7M5.500 15.500V12h13v3.500",
  ),
  path: stroke(
    "M3.5 17h4a3 3 0 0 0 3-3v-4a3 3 0 0 1 3-3H19M16 3.500L19.500 7 16 10.500",
  ),
  split: stroke(
    "M3 12h17M17 9l3 3-3 3M7.500 12c3.500 0 2.500-6.500 6.500-6.500h3M7.500 12c3.500 0 2.500 6.500 6.500 6.500h3",
  ),
  tiles: `<g fill="${ink}" stroke="none"><rect x="3.500" y="3.500" width="7.700" height="7.700" rx="2"/><rect x="12.800" y="3.500" width="7.700" height="7.700" rx="2"/><rect x="3.500" y="12.800" width="7.700" height="7.700" rx="2"/><rect x="12.800" y="12.800" width="7.700" height="7.700" rx="2" opacity=".5"/></g>`,
  puzzle: fill(
    "M4 7.500h5a2.300 2.300 0 1 1 4.500 0h5v4.800a2.300 2.300 0 1 0 0 4.500V21H4z",
    strong,
  ),
  folders: stroke(
    "M3 4.500h5l1.800 2.200H14v4.800H3zM6 11.500V19h7M13 16h8v5.500h-8z",
  ),
  radar:
    `<g fill="none"><circle cx="12" cy="12" r="9.500"/><circle cx="12" cy="12" r="5.300"/></g>` +
    stroke("M12 12l6.800-6.600") +
    dot(7.4, 14.8, 1.8, strong),
  globe:
    `<g fill="none"><circle cx="11" cy="11" r="8.500"/><ellipse cx="11" cy="11" rx="3.600" ry="8.500"/></g>` +
    stroke("M2.500 11h17") +
    fill("M12.500 12.500l9.500 3.500-4 1.700-1.700 4z", strong),
  terminal:
    box(2.5, 4, 19, 16, light, 2.2) +
    stroke("M6.500 9l3.300 3-3.300 3M12.500 15.500h5"),
};
const github =
  "M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.450 7.590c-.4.08-.55-.17-.55-.38 0-.27.01-1.130.01-2.200 0-.75-.25-1.230-.54-1.480 1.780-.2 3.650-.88 3.650-3.950 0-.88-.31-1.590-.82-2.150.08-.2.36-1.020-.08-2.120 0 0-.67-.22-2.200.82-.64-.18-1.320-.27-2-.27-.68 0-1.360.09-2 .27-1.530-1.030-2.200-.82-2.200-.82-.44 1.100-.16 1.920-.08 2.120-.51.56-.82 1.280-.82 2.150 0 3.060 1.860 3.750 3.640 3.950-.23.2-.44.55-.51 1.070-.46.21-1.610.55-2.330-.66-.15-.24-.6-.83-1.230-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.130.16.45.68 1.310 2.690.94 0 .67.01 1.300.01 1.490 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.420 3.580-8 8-8Z";
export const githubMark = (size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="${github}"/></svg>`;

// What is written on the sheet of a file.
const sheets: Partial<Record<Glyph, string>> = {
  page: stroke("M8 13h9M8 17h6") + stroke("M8 8.500h5", strong),
  "page-folder": fill("M7 10h3.500l1.300 1.500H18V19H7z", soft),
  "page-list": stroke(
    "M7.5 10l1.200 1.200 2-2.300M13 10.200h4.500M7.500 15.800L8.700 17l2-2.300M13 16h4.500",
  ),
  "page-check":
    dot(12.5, 13, 5, soft) + stroke("M10.300 13.200l1.600 1.600 2.900-3.300"),
  "page-table":
    box(7, 9, 11, 10, light, 0.8) +
    fill("M7 9h11v3.300H7z", soft) +
    stroke("M12.500 9v10M7 15.700h11"),
  "page-arrow": fill(
    "M7 11.700h5V8.900l5.800 5.100-5.800 5.100v-2.800H7z",
    strong,
  ),
  "page-braces": stroke(
    "M10.500 8.500c-2 0-1.500 2-1.500 3s-.3 2-1.700 2c1.400 0 1.700 1 1.700 2s-.5 3 1.500 3M14.500 8.500c2 0 1.500 2 1.500 3s.3 2 1.700 2c-1.400 0-1.700 1-1.700 2s.5 3-1.500 3",
    strong,
  ),
};

// The tile, its lines, the strong and the soft detail.
const palette: Record<Tone, [string, string, string, string]> = {
  sand: ["#eddfce", "#943e16", "#e98b53", "#f4c39b"],
  green: ["#d8ece1", "#176849", "#5fb98e", "#a9dbc1"],
  blue: ["#dde8f7", "#27539a", "#77a3e6", "#b5cff3"],
  violet: ["#dedef9", "#494392", "#958ee6", "#c2bdf3"],
  lime: ["#dfebcd", "#536e21", "#9cbd5a", "#c8dd9f"],
  rose: ["#f7ddd7", "#a13b29", "#ec8a75", "#f4b9ac"],
  accent: ["#fbe2d5", "#b3400f", "#ff853e", "#f4c39b"],
  dark: ["#1c2127", "#ffffff", "#ff6c38", "#f4c39b"],
  plain: ["#ebedea", "#4a4c46", "#e06a33", "#f4c39b"],
};
// The mark of the whole system is the only tile filled with the main colour.
const systemTile = ["#bd420e", "#ffffff", "#ffffff", "#ffffff"] as const;
const coloursOf = (glyph: Glyph, tone: Tone) =>
  glyph === "tiles" && tone === "accent" ? systemTile : palette[tone];
type Colours = (typeof palette)[Tone] | typeof systemTile;
const svg = (
  size: number,
  colours: Colours,
  content: string,
  cls = "tl-ic",
) => {
  const [, line, accent, detail] = colours;
  return `<svg class="${cls}" style="--k:${line};--h:${accent};--m:${detail}" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true">${content}</svg>`;
};
const lines = (content: string, width = 1.9) =>
  `<g fill="none" stroke="${ink}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${content}</g>`;

export function glyphIcon(
  { glyph, tone = "plain" }: { glyph: Glyph; tone?: Tone | undefined },
  size = 40,
) {
  const colours = coloursOf(glyph, tone);
  const tile = `<rect x="1" y="1" width="46" height="46" rx="12" fill="${colours[0]}"/>`;
  if (glyph === "github")
    return svg(
      size,
      colours,
      `${tile}<path transform="translate(9 9) scale(1.875)" d="${github}" fill="${ink}"/>`,
    );
  const sheet = sheets[glyph];
  if (sheet)
    return svg(
      size,
      colours,
      `${tile}<g transform="translate(6.500 5.500) scale(.77)"><path d="M8 2h22l11 11v31a2.500 2.500 0 0 1-2.500 2.500H8A2.500 2.500 0 0 1 5.500 44V4.500A2.500 2.500 0 0 1 8 2z" fill="#fff" stroke="${ink}" stroke-width="2.400"/><path d="M30 2v11h11z" fill="${soft}" stroke="${ink}" stroke-width="2.400" stroke-linejoin="round"/><g transform="translate(6.500 8) scale(1.300)">${lines(sheet)}</g></g>`,
    );
  return svg(
    size,
    colours,
    `${tile}<g transform="translate(10.100 10.100) scale(1.160)">${lines(drawn[glyph] ?? "")}</g>`,
  );
}

export const personIcon = (size = 44) =>
  svg(
    size,
    palette.plain,
    '<circle cx="24" cy="24" r="23" fill="#242622"/><circle cx="24" cy="18.500" r="6" fill="#fff"/><path d="M12.500 37c.8-6.500 5.500-9.500 11.500-9.500S34.700 30.500 35.500 37A18 18 0 0 1 24 41a18 18 0 0 1-11.500-4z" fill="#fff"/>',
    "tl-ic round",
  );
export const performerIcon = (size = 44) =>
  svg(
    size,
    palette.plain,
    '<circle cx="24" cy="24" r="23" fill="#e4e6e1"/><g fill="none" stroke="#242622" stroke-width="2.400" stroke-linecap="round" stroke-linejoin="round"><rect x="13.500" y="18" width="21" height="15.500" rx="4"/><path d="M24 18v-4.500M19.500 25v1.500M28.500 25v1.500"/></g>',
    "tl-ic round",
  );

/** Without a drawing of its own a thing still shows what it is. */
export const kindGlyph = {
  system: { glyph: "tiles", tone: "accent" },
  pipeline: { glyph: "path", tone: "accent" },
  skill: { glyph: "puzzle", tone: "sand" },
  program: { glyph: "terminal", tone: "blue" },
  file: { glyph: "page", tone: "plain" },
  service: { glyph: "page-list", tone: "plain" },
  other: { glyph: "book", tone: "green" },
} as const satisfies Record<string, { glyph: Glyph; tone: Tone }>;

const signs = {
  copy: "M5.500 5.500h8v8h-8zM10.500 5.500v-3h-8v8h3",
  ok: "M3 8.500l3.300 3.300L13 4.700",
  cross: "M4.500 4.500l7 7M11.500 4.500l-7 7",
} as const;
export const sign = (key: keyof typeof signs, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.400" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${signs[key]}"/></svg>`;
/** Every name of the contract has a drawing. */
export const missingGlyphs = () =>
  glyphs.filter((name) => name !== "github" && !drawn[name] && !sheets[name]);
