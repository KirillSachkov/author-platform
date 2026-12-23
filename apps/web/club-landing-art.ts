// PROTOTYPE, throw away. Illustrations of the club landing.
// One language: slabs made like the club card, a glowing line of work,
// and two pointers – a cream one for the person, an orange one for the agent.
type Material = "coal" | "cream" | "ember";
type Ground = "coal" | "cream" | "ember" | "peach" | "cocoa";
const edge = { coal: "#0b0c0a", cream: "#d8bd9c", ember: "#8f2e06" };

const stops = (...list: [number, string, number?][]) =>
  list
    .map(
      ([at, color, opacity]) =>
        `<stop offset="${at}" stop-color="${color}"${opacity === undefined ? "" : ` stop-opacity="${opacity}"`}/>`,
    )
    .join("");
const down = (id: string, ...list: Parameters<typeof stops>) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2=".35" y2="1">${stops(...list)}</linearGradient>`;
const radial = (id: string, ...list: Parameters<typeof stops>) =>
  `<radialGradient id="${id}">${stops(...list)}</radialGradient>`;
const defs = [
  down("a-coal", [0, "#45463f"], [0.5, "#262722"], [1, "#171815"]),
  down("a-cream", [0, "#fffefb"], [1, "#f3e2cd"]),
  down("a-ember", [0, "#ffa566"], [0.5, "#f8702a"], [1, "#d24a0e"]),
  down("g-coal", [0, "#33342f"], [1, "#141512"]),
  down("g-cream", [0, "#fff8ee"], [1, "#f8dcbd"]),
  down("g-ember", [0, "#ff9a58"], [1, "#c23f08"]),
  down("g-peach", [0, "#ffe2c4"], [1, "#ffb67a"]),
  down("g-cocoa", [0, "#74300f"], [1, "#260e06"]),
  `<linearGradient id="a-rim" x1="0" y1="0" x2="0" y2="1">${stops([0, "#fff", 0.75], [0.35, "#fff", 0.06], [1, "#fff", 0])}</linearGradient>`,
  radial("a-light", [0, "#fff", 0.42], [1, "#fff", 0]),
  radial("a-glow", [0, "#ff7a2f", 0.75], [1, "#ff7a2f", 0]),
  `<filter id="a-ptr" x="-40%" y="-40%" width="190%" height="200%"><feDropShadow dx="0" dy="1.300" stdDeviation="1.100" flood-color="#2a0d02" flood-opacity=".5"/></filter>`,
  `<filter id="a-sh" x="-30%" y="-30%" width="160%" height="180%"><feDropShadow dx="0" dy="9" stdDeviation="8" flood-color="#2a0d02" flood-opacity=".42"/></filter>`,
  `<filter id="a-sm" x="-40" y="-40" width="560" height="280" filterUnits="userSpaceOnUse"><feDropShadow dx="0" dy="3" stdDeviation="2.4" flood-color="#2a0d02" flood-opacity=".5"/></filter>`,
].join("");

const bar = (
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  r = h / 2,
) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
const slab = (
  x: number,
  y: number,
  w: number,
  h: number,
  material: Material,
  inside = "",
  { r = 16, turn = 0 } = {},
) =>
  `<g transform="translate(${x} ${y}) rotate(${turn} ${w / 2} ${h / 2})"><g filter="url(#a-sh)">${bar(0, 5, w, h, edge[material], r)}${bar(0, 0, w, h, `url(#a-${material})`, r)}</g><rect x=".75" y=".75" width="${w - 1.5}" height="${h - 1.5}" rx="${r - 0.75}" fill="none" stroke="url(#a-rim)" stroke-width="1.5"/>${inside}</g>`;
const person = (x: number, y: number, s = 2.3) =>
  `<g transform="translate(${x} ${y}) scale(${-s} ${s})" filter="url(#a-ptr)"><path d="M0 0 16.5 7.5l-7 2.6L6.6 17.5z" fill="#fff6e6" stroke="#2b2823" stroke-width="1.1" stroke-linejoin="round"/></g>`;
const agent = (x: number, y: number, s = 2.3) =>
  `<g transform="translate(${x} ${y}) scale(${s})" filter="url(#a-ptr)"><path d="M0 0 16.5 7.5l-7 2.6L6.6 17.5z" fill="#ff7a2f" stroke="#7a2605" stroke-width="1.1" stroke-linejoin="round"/></g>`;
const line = (d: string, color: string, width = 8, more = "") =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${more}/>`;
const energy = (d: string, width = 8) =>
  line(d, "#ff7a2f", width * 2.6, ' opacity=".22"') + line(d, "#ff7a2f", width);
const tick = (x: number, y: number, s: number, color: string, width = 5) =>
  line(
    `M${x} ${y}l${s * 0.38} ${s * 0.36} ${s * 0.62}-${s * 0.74}`,
    color,
    width,
  );
const glow = (x: number, y: number, r: number) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#a-glow)"/>`;
const node = (x: number, y: number, color: string, r = 11) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="#fffaf2" stroke="${color}" stroke-width="7"/>`;
const pale = "#ffffff3d";
const ink = "#26272226";
const fire = "#ff7a2f";

const scenes = {
  terminal: [
    "ember",
    slab(
      50,
      28,
      214,
      122,
      "coal",
      [0, 1, 2]
        .map(
          (i) =>
            `<circle cx="${20 + i * 14}" cy="18" r="4" fill="${i ? pale : fire}"/>`,
        )
        .join("") +
        line("M24 46l15 14-15 14", fire, 8) +
        bar(54, 68, 44, 9, "#fff6e6") +
        bar(24, 92, 128, 8, pale) +
        bar(160, 92, 28, 8, pale),
      { r: 18, turn: -4 },
    ) + agent(220, 104, 3),
  ],
  live: [
    "coal",
    glow(160, 90, 130) +
      [30, 54, 84, 58, 104]
        .flatMap((h, i) => [
          bar(30 + i * 18, 90 - h / 2, 10, h, "url(#a-ember)", 5),
          bar(280 - i * 18, 90 - h / 2, 10, h, "url(#a-ember)", 5),
        ])
        .join("") +
      slab(
        126,
        55,
        68,
        68,
        "cream",
        `<path d="M27 20.500 50 34 27 47.500z" fill="#c8430b" stroke="#c8430b" stroke-width="6" stroke-linejoin="round"/>`,
        { r: 34 },
      ),
  ],
  history: [
    "cream",
    `<g filter="url(#a-sm)">${line("M-10 134H330", "#2b2c27", 9)}</g>` +
      energy("M62 134C108 134 92 58 142 58H186C236 58 222 134 268 134", 9) +
      node(62, 134, "#2b2c27") +
      node(142, 58, fire) +
      node(268, 134, "#2b2c27") +
      agent(190, 60, 3),
  ],
  skills: [
    "peach",
    slab(62, 100, 92, 52, "coal", bar(20, 22, 52, 8, pale), { r: 14 }) +
      slab(164, 100, 92, 52, "cream", bar(20, 22, 52, 8, ink), { r: 14 }) +
      slab(104, 32, 100, 52, "ember", bar(22, 22, 56, 8, "#fff6e6d9"), {
        r: 14,
        turn: -9,
      }) +
      agent(192, 52, 3),
  ],
  wiki: [
    "cocoa",
    glow(160, 100, 130) +
      slab(56, 38, 92, 118, "cream", bar(16, 20, 50, 7, ink), {
        r: 13,
        turn: -15,
      }) +
      slab(172, 38, 92, 118, "cream", bar(16, 20, 50, 7, ink), {
        r: 13,
        turn: 15,
      }) +
      slab(
        110,
        26,
        100,
        128,
        "cream",
        bar(17, 22, 66, 8, "#2b2c27") +
          bar(17, 44, 66, 7, ink) +
          bar(17, 60, 66, 9, fire) +
          bar(17, 78, 46, 7, ink) +
          bar(17, 94, 58, 7, ink),
        { r: 14 },
      ) +
      person(182, 92, 3),
  ],
  projects: [
    "ember",
    `<g transform="translate(78 24)"><g filter="url(#a-sh)"><path d="M0 22Q0 8 14 8H54Q61 8 65 14L71 22H150Q164 22 164 36V116Q164 130 150 130H14Q0 130 0 116Z" fill="url(#a-coal)"/></g></g>` +
      slab(98, 28, 118, 84, "cream", bar(16, 14, 60, 7, ink), {
        r: 11,
        turn: -4,
      }) +
      slab(72, 74, 176, 82, "ember", bar(20, 54, 44, 9, "#fff6e6d9"), {
        r: 17,
      }) +
      person(228, 104, 2.8),
  ],
  loop: [
    "coal",
    glow(160, 90, 125) +
      `<g filter="url(#a-sm)">${line("M196.800 45.100A58 58 0 1 1 145 34", "url(#a-ember)", 16)}<path d="M140 12 170 30 142 54z" fill="#ff9a58" stroke="#ff9a58" stroke-width="6" stroke-linejoin="round"/></g>` +
      person(154, 72, 2.5) +
      agent(166, 72, 2.5),
  ],
  factory: [
    "peach",
    `<g filter="url(#a-sm)">${line("M-10 98H330", "#2b2c27", 12)}</g>` +
      energy("M-10 98H200", 5) +
      slab(
        28,
        66,
        66,
        62,
        "cream",
        bar(15, 20, 26, 7, ink) + bar(15, 35, 36, 7, ink),
      ) +
      slab(
        122,
        58,
        76,
        74,
        "ember",
        line("M20 27H56M20 47H56", "#fff6e6b3", 5) +
          `<circle cx="46" cy="27" r="8" fill="#fff6e6"/><circle cx="29" cy="47" r="8" fill="#fff6e6"/>`,
        { r: 19 },
      ) +
      slab(226, 66, 66, 62, "coal", tick(19, 32, 28, fire, 8)),
  ],
  checks: [
    "ember",
    slab(
      64,
      22,
      182,
      132,
      "cream",
      [0, 1, 2]
        .map(
          (i) =>
            (i < 2
              ? bar(18, 17 + i * 36, 27, 27, "url(#a-ember)", 8) +
                tick(25, 31 + i * 36, 14, "#fff", 4.5)
              : `<rect x="20" y="91" width="23" height="23" rx="7" fill="none" stroke="#cdb497" stroke-width="4"/>`) +
            bar(58, 26 + i * 36, [92, 70, 82][i]!, 9, i < 2 ? "#2b2c27" : ink),
        )
        .join(""),
      { r: 18, turn: 3 },
    ) + person(240, 106, 3),
  ],
  dialogue: [
    "cocoa",
    glow(200, 110, 130) +
      slab(
        44,
        26,
        156,
        58,
        "cream",
        bar(20, 18, 104, 8, "#2b2c27") + bar(20, 34, 70, 8, ink),
        { r: 22 },
      ) +
      slab(
        120,
        96,
        152,
        56,
        "ember",
        [0, 1, 2]
          .map(
            (i) =>
              `<circle cx="${50 + i * 26}" cy="28" r="7.500" fill="#fff6e6"/>`,
          )
          .join(""),
        { r: 22 },
      ) +
      agent(254, 128, 2.8),
  ],
  route: [
    "cream",
    glow(252, 56, 90) +
      line(
        "M70 134C132 150 108 74 166 88S206 62 240 58",
        "#2b2c27",
        8,
        ' stroke-dasharray="1 17"',
      ) +
      `<g filter="url(#a-sh)"><circle cx="252" cy="56" r="33" fill="url(#a-ember)"/><circle cx="252" cy="56" r="20" fill="#fffaf2"/><circle cx="252" cy="56" r="9" fill="#d24a0e"/></g>` +
      person(74, 116, 3.2),
  ],
  rights: [
    "coal",
    glow(160, 100, 120) +
      `<g filter="url(#a-sh)">${line("M130 84V60a30 30 0 0 1 60 0V84", "#fff1de", 15)}</g>` +
      slab(
        104,
        76,
        112,
        80,
        "ember",
        `<circle cx="56" cy="34" r="11" fill="#3a1605"/>${bar(51, 36, 10, 24, "#3a1605", 5)}`,
        { r: 22 },
      ) +
      agent(226, 60, 2.6),
  ],
  modules: [
    "peach",
    `<g filter="url(#a-sm)">${line("M120 62H200M120 124H200M112 60V126", "#2b2c27", 8)}</g>` +
      energy("M208 60V126", 8) +
      slab(74, 32, 78, 54, "coal", bar(18, 23, 40, 8, pale), { r: 14 }) +
      slab(168, 32, 78, 54, "ember", bar(18, 23, 40, 8, "#fff6e6d9"), {
        r: 14,
      }) +
      slab(74, 98, 78, 54, "cream", bar(18, 23, 40, 8, ink), { r: 14 }) +
      slab(168, 98, 78, 54, "coal", bar(18, 23, 40, 8, fire), { r: 14 }),
  ],
} satisfies Record<string, [Ground, string]>;
export type Scene = keyof typeof scenes;

// Wide pictures of the two courses stand on the colour of their tile.
const courses = {
  engineering:
    glow(250, 90, 200) +
    `<g filter="url(#a-sm)">${line("M-10 150H90C130 150 120 60 170 60", "#3a1605", 11)}</g>` +
    line("M-10 150H90C130 150 120 60 170 60", "#ffd3ac", 4) +
    line("M330 120C390 120 372 64 412 64", "#ffd3ac", 6) +
    slab(
      30,
      116,
      62,
      60,
      "cream",
      bar(14, 19, 24, 7, ink) + bar(14, 33, 34, 7, ink),
    ) +
    slab(
      128,
      26,
      224,
      146,
      "coal",
      [0, 1, 2]
        .map(
          (i) =>
            `<circle cx="${20 + i * 14}" cy="18" r="4" fill="${i ? pale : fire}"/>`,
        )
        .join("") +
        line(
          "M46 62 26 82l20 20M88 62l20 20-20 20M74 56 60 108",
          "#fff6e6",
          7,
        ) +
        bar(132, 58, 66, 9, fire) +
        bar(132, 78, 46, 9, pale) +
        bar(132, 98, 58, 9, "#ffb07c") +
        bar(26, 124, 90, 7, pale),
      { r: 20, turn: -3 },
    ) +
    slab(388, 34, 62, 62, "ember", tick(17, 32, 28, "#fff6e6", 8), { r: 20 }) +
    agent(340, 126, 3.4),
  system:
    `<circle cx="240" cy="104" r="120" fill="url(#a-light)"/>` +
    `<g filter="url(#a-sm)">${line("M92 62C150 62 140 104 200 104M92 154C150 154 150 104 200 104M392 62C330 62 340 104 280 104M392 154C330 154 330 104 280 104", "#2b2c27", 6)}</g>` +
    slab(48, 30, 84, 58, "ember", line("M18 22H66M18 38H50", "#fff6e6d9", 7), {
      r: 16,
      turn: -5,
    }) +
    slab(
      50,
      122,
      80,
      60,
      "cream",
      bar(15, 17, 50, 8, "#2b2c27") + bar(15, 34, 34, 8, ink),
      { r: 16, turn: 4 },
    ) +
    slab(
      350,
      30,
      84,
      58,
      "cream",
      [0, 1, 2]
        .map(
          (i) => `<circle cx="${24 + i * 18}" cy="29" r="6" fill="#d24a0e"/>`,
        )
        .join(""),
      { r: 22, turn: 4 },
    ) +
    slab(352, 122, 80, 60, "coal", tick(24, 31, 30, fire, 8), {
      r: 16,
      turn: -4,
    }) +
    slab(164, 46, 152, 112, "coal", "", { r: 24 }) +
    glow(240, 104, 70) +
    person(234, 82, 3) +
    agent(247, 82, 3),
};

export const artDefs = `<svg class="art-defs" width="0" height="0" aria-hidden="true"><defs>${defs}${Object.entries(
  scenes,
)
  .map(
    ([name, [ground, body]]) =>
      `<symbol id="s-${name}" viewBox="0 0 320 180"><rect width="320" height="180" fill="url(#g-${ground})"/><circle cx="60" cy="0" r="170" fill="url(#a-light)" opacity="${ground === "coal" || ground === "cocoa" ? 0.3 : 0.9}"/>${body}</symbol>`,
  )
  .join("")}</defs></svg>`;
export const scene = (name: Scene) =>
  `<svg class="art" viewBox="0 0 320 180" aria-hidden="true"><use href="#s-${name}"/></svg>`;
export const courseArt = (name: keyof typeof courses) =>
  `<svg class="art" viewBox="0 0 480 200" aria-hidden="true">${courses[name]}</svg>`;
export const sceneNames = Object.keys(scenes) as Scene[];
