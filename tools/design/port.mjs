// Derives the product's stylesheet and graphics from the editable design.
// Usage: node tools/design/port.mjs <output directory>
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const canvas = new URL("../../design/canvas/project/", import.meta.url);
const read = (name) => readFile(new URL(name, canvas), "utf8");
const styleOf = (html) => /<style>([\s\S]*?)<\/style>/.exec(html)[1];

function parse(source) {
  const css = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const nodes = [];
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf("{", at);
    if (open < 0) break;
    let depth = 1;
    let end = open + 1;
    for (; depth; end++)
      depth += css[end] === "{" ? 1 : css[end] === "}" ? -1 : 0;
    nodes.push({
      head: css.slice(at, open).trim(),
      body: css.slice(open + 1, end - 1).trim(),
    });
    at = end;
  }
  return nodes;
}
function splitSelectors(list) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === "(") depth++;
    else if (list[i] === ")") depth--;
    else if (list[i] === "," && !depth) {
      out.push(list.slice(from, i).trim());
      from = i + 1;
    }
  }
  return [...out, list.slice(from).trim()];
}

// The prototype's frame, side panel, unchosen navigation variants and messenger
// imitation stay on the canvas.
const demo =
  /(?:^|[\s.:])(?:panel|ph|pl|pd|vgrid|scs|scb|scn|task|tstat|ok|dev|scr|island|punch|safe|d360|d390|d768|d1440|d1280|d320|d430|d844|d1024|s54|s32|s24|nv-(?:float|list|caps|dock|hmenu)|nvf|tg|tgbar|tgav|tgnote|msg|msgw|msgbtns|tgfoot|landw|extb|icC|withnav)(?![\w-])/;
const screens = [
  // Each alternative keeps the original specificity.
  [/\.app:is\(\.Ld, \.Lt\.wide\)/, ".app.app.app", "(min-width: 1000px)"],
  [/\.app:is\(\.Lm, \.Lt\)/, ".app.app", "(max-width: 1199.98px)"],
  [/\.app:is\(\.Lt, \.Ld\)/, ".app.app", "(min-width: 700px)"],
  [
    /\.app\.Lt\.wide/,
    ".app.app.app",
    "(min-width: 1000px) and (max-width: 1199.98px)",
  ],
  [/\.d1920 \.app\.Ld/, ".app.app.app", "(min-width: 1800px)"],
  [/\.app\.Lm/, ".app.app", "(max-width: 699.98px)"],
  [/\.app\.Lt/, ".app.app", "(min-width: 700px) and (max-width: 1199.98px)"],
  [/\.app\.Ld/, ".app.app", "(min-width: 1200px)"],
  [
    /\.app\.short/,
    ".app.app",
    "(min-width: 700px) and (max-width: 1199.98px) and (max-height: 480px)",
  ],
];
const anchored = /\.(?:nav|side|bbar|scrim|sheet|toast|skel)$/;
function declarations(selector, body) {
  // The page scrolls as a document: the frame's panes become fixed or in-flow.
  if (/\.main$/.test(selector))
    return body
      .replace(/(^|;)(?:left:0;right:0;top:0;bottom:0)/, "$1")
      .replace(/position:absolute;?/, "position:relative;")
      .replace(/(^|;)left:/g, "$1margin-left:")
      .replace(/(^|;)top:/g, "$1margin-top:");
  if (selector === ".app") return "position:relative;min-height:100dvh";
  if (selector === ".scroll") return "";
  if (anchored.test(selector))
    return body.replace("position:absolute", "position:fixed");
  return body;
}
function learnerRule(selector, body) {
  if (demo.test(selector)) return [];
  let media = "";
  selector = selector.replace(
    /\.app((?:\.[\w-]+)*)(\.L[mtd])(?![\w-])/,
    ".app$2$1",
  );
  for (const [pattern, replacement, query] of screens)
    if (pattern.test(selector)) {
      selector = selector.replace(pattern, replacement);
      media = query;
      break;
    }
  if (/\.(?:Lm|Lt|Ld|wide|d1920)(?![\w-])/.test(selector))
    throw Error("Unmapped screen class in " + selector);
  const text = declarations(selector, body);
  if (!text) return [];
  selector = selector
    .replace(/(^|\s)button(?=[:\s]|$)/g, "$1:is(button,a)")
    .replace(/^a(?=:|$)/, ".prose p a");
  if (selector === "body") return [];
  const dark = /^\.app((?:\.app)*)\.dark(?![\w-])/.exec(selector);
  if (!dark) return [{ media, selector, text }];
  const rest = selector.slice(dark[0].length);
  if (!rest && text.startsWith("--")) {
    const tokens = text.replace(/;?(?:background|color):var[^;]*/g, "");
    return [
      { media, selector: ':root[data-scheme="dark"]', text: tokens },
      {
        media: "(prefers-color-scheme: dark)",
        selector: ":root:not([data-scheme])",
        text: tokens,
      },
    ];
  }
  const inner = ".app.app" + dark[1] + rest;
  const all = (extra) => [media, extra].filter(Boolean).join(" and ");
  return [
    {
      media,
      selector: `:where(:root[data-scheme="dark"]) ${inner}`,
      text,
    },
    {
      media: all("(prefers-color-scheme: dark)"),
      selector: `:where(:root:not([data-scheme])) ${inner}`,
      text,
    },
  ];
}
function convert(nodes, rule) {
  let out = "";
  for (const { head, body } of nodes) {
    if (head.startsWith("@keyframes")) {
      out += `${head} {${body}}\n`;
      continue;
    }
    if (head.startsWith("@")) {
      const inner = convert(parse(body), rule);
      if (inner) out += `${head} {\n${inner}}\n`;
      continue;
    }
    const rules = splitSelectors(head).flatMap((s) => rule(s, body));
    // Neighbouring selectors sharing a screen stay in one rule.
    for (let i = 0; i < rules.length; ) {
      const { media, text } = rules[i];
      const selectors = [];
      for (; rules[i]?.media === media && rules[i]?.text === text; i++)
        selectors.push(rules[i].selector);
      const block = `${selectors.join(",\n")} {${text}}\n`;
      out += media ? `@media ${media} {\n${block}}\n` : block;
    }
  }
  return out;
}

const boardOnly =
  /(?:^|\s)\.(?:board|bhead|bk|bt|bd|notes|note|frames|fl|isl|dev)(?![\w-])/;
function authorRule(selector, body) {
  const framed = /^\.dev\.(d|t|p) (.+)$/.exec(selector);
  if (framed) {
    const [, device, rest] = framed;
    if (/^\.(?:scr|vp)$/.test(rest) || rest === ".sideb") return [];
    const media = {
      p: "(max-width: 699.98px)",
      t: "(min-width: 700px) and (max-width: 1199.98px)",
      d: "(min-width: 1200px)",
    }[device];
    return [{ media, selector: `.work.work ${rest}`, text: body }];
  }
  if (boardOnly.test(selector) || /^(?:body|\*)/.test(selector))
    return [];
  if (selector === ":root") return [{ media: "", selector, text: body }];
  if (/^\.(?:scr|vp)$/.test(selector)) return [];
  return [
    {
      media: "",
      selector: selector.startsWith("@") ? selector : ".work " + selector,
      text: body,
    },
  ];
}

const [app, author] = await Promise.all([
  read("App.dc.html"),
  read("AuthorCourse.dc.html"),
]);
const note =
  "/* Derived from the design by tools/design/port.mjs. Edit the design source. */\n";
const learner = note + convert(parse(styleOf(app)), learnerRule);
const work = note + convert(parse(styleOf(author)), authorRule);

const graphics = {};
const markup = app.slice(app.indexOf("</helmet>"), app.indexOf("</x-dc>"));
const clean = (svg) =>
  svg.replace(/\s+/g, " ").replace(/> </g, "><").trim();
for (const container of ["anDart", "pcov"]) {
  const pattern = new RegExp(
    `<(?:span|button) class="${container}"[^>]*>([\\s\\S]*?)</(?:span|button)>`,
  );
  const body = pattern.exec(markup)[1];
  for (const [, name, svg] of body.matchAll(
    /\.is(\w+) }}"[^>]*>\s*(<svg[\s\S]*?<\/svg>)/g,
  ))
    graphics[`${container}-${name.toLowerCase()}`] = clean(svg);
  if (container === "pcov") {
    const order = /<div class="pord"><span class="pcov">([\s\S]*?)<\/span>/.exec(
      markup,
    )[1];
    for (const [, name, svg] of order.matchAll(
      /\.is(\w+) }}"[^>]*>\s*(<svg[\s\S]*?<\/svg>)/g,
    ))
      graphics[`pcov-${name.toLowerCase()}`] = clean(svg);
  }
}
graphics.tcov = clean(
  /<span class="tcov"[^>]*>(<svg[\s\S]*?<\/svg>)/.exec(markup)[1],
);
graphics.wave = clean(/<svg class="wave"[\s\S]*?<\/svg>/.exec(markup)[0]);
// Icons keep the names of the shared author set; the learner set adds its own.
const common = await readFile(
  new URL("../../design/tools/pages/common.py", import.meta.url),
  "utf8",
);
const icons = {};
for (const [, name, inner] of common.matchAll(
  /^ '(\w+)': '(<(?:path|rect|circle)[^\n]*)',$/gm,
))
  icons[name] = inner;
const learnerIcons = {
  first: /iPath }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  star: /iKey }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  radio: /iLive }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  done: /iDone }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  doc: /iDoc }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  book: /iBook }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  chat: /iChat }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  home: /t\.iHome }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  grid: /t\.iGrid }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  file: /t\.iFile }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  theme: /flipTheme }}"><svg[^>]*>([\s\S]*?)<\/svg>/,
  person: /sava" style="[^"]*"><svg[^>]*>([\s\S]*?)<\/svg>/,
  crown: /class="crown"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  compass: /class="npi"><svg[^>]*>([\s\S]*?)<\/svg>/,
  chevron: /class="nps">[\s\S]*?<svg[^>]*>([\s\S]*?)<\/svg>/,
  arrowsmall: /goLives }}">Все эфиры<svg[^>]*>([\s\S]*?)<\/svg>/,
  cross: /anx"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  pin: /anpin"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  check: /sti done"><svg[^>]*>([\s\S]*?)<\/svg>/,
  play: /class="cmi"><svg[^>]*>([\s\S]*?)<\/svg>/,
  bell: /class="bellb[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  video: /r\.vid }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  text: /r\.txt }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  clip: /r\.isFile }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  files: /aria-label="Есть файлы" role="img">([\s\S]*?)<\/svg>/,
  mark: /r\.isMark }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  lock: /aria-label="Закрыт" role="img">([\s\S]*?)<\/svg>/,
  template: /class="fth"><svg[^>]*>([\s\S]*?)<\/svg>/,
  download: /class="dl"><svg[^>]*>([\s\S]*?)<\/svg>/,
  search: /class="searchw"><svg[^>]*>([\s\S]*?)<\/svg>/,
  filter: /openSheet }}"><svg[^>]*>([\s\S]*?)<\/svg>/,
  sort: /mb\.orderText }}<svg[^>]*>([\s\S]*?)<\/svg>/,
  next: /cs\.contText }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  down: /class="i chev[^>]*>([\s\S]*?)<\/svg>/,
  arrow: /aria-label="Назад" @?onClick="\{\{ back \}\}"><svg[^>]*>([\s\S]*?)<\/svg>/,
  return: /doReturn }}"><svg[^>]*>([\s\S]*?)<\/svg>/,
  alert: /class="verr"><svg[^>]*>([\s\S]*?)<\/svg>/,
  prev: /ls\.noPrev }}"><svg[^>]*>([\s\S]*?)<\/svg>Пред/,
  list: /class="bb mid"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  forward: /След\.<svg[^>]*>([\s\S]*?)<\/svg>/,
  discuss: /ls\.discuss }}"><svg[^>]*>([\s\S]*?)<\/svg>/,
  card: /py\.iCard }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  bank: /py\.iBank }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  clock: /py\.iClock }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  offline: /py\.iOff }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  okay: /py\.iOk }}"[^>]*><svg[^>]*>([\s\S]*?)<\/svg>/,
  tg: /au\.goTg }}"><svg[^>]*>([\s\S]*?)<\/svg>/,
};
for (const [name, pattern] of Object.entries(learnerIcons)) {
  const found = pattern.exec(markup);
  if (!found) throw Error("Missing learner icon " + name);
  graphics["icon-" + name] = clean(found[1]);
}
for (const [name, inner] of Object.entries(icons))
  graphics["work-" + name] = inner;
// Reader cards, checkout and editor share the same source artwork.
delete graphics["pcov-first"];
for (const file of (await readdir(new URL("catalogue/", canvas))).sort()) {
  if (/^(cover|colcov)-[a-z]+\.svg$/.test(file))
    graphics[file.slice(0, -4)] = (await read("catalogue/" + file)).trim();
}

const out = process.argv[2];
if (!out) throw Error("Output directory required");
await mkdir(out, { recursive: true });
await writeFile(join(out, "learner.css"), learner);
await writeFile(join(out, "author.css"), work);
await writeFile(
  join(out, "graphics.json"),
  JSON.stringify(graphics, null, 1) + "\n",
);
