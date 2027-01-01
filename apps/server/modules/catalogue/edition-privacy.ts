import { withoutPersonalLinks } from "../../../../packages/contracts/personal-urls.js";
import type { ClubBundle } from "../../../../packages/contracts/club-library.js";

export type Finding = { place: string; kind: string };

const placeholder =
  /^(?:shared|users?|username|name|you|me|reader|runner|example|node|app|someone)$/i;
const example =
  /(?:^|\.)(?:example|test|invalid|localhost)$|(?:^|\.)example\.(?:com|org|net)$/i;

function network(address: string) {
  const [a = 0, b = 0, c = 0] = address.split(".").map(Number);
  if (address.split(".").some((part) => Number(part) > 255)) return false;
  // Loopback, the unspecified address, masks and the three documentation blocks.
  return !(
    a === 127 ||
    a === 0 ||
    a === 255 ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

// Each rule names only the kind. The value itself never reaches a reply or a log.
// A text can be a run of 128 thousand signs: a pattern starts at the edge of a word
// or has a limit, otherwise it walks the same run again from every sign.
const rules: {
  kind: string;
  pattern: RegExp;
  real?: (match: RegExpExecArray) => boolean;
}[] = [
  {
    kind: "личный путь",
    // From the root of a disk: «~/work/home/notes» names nobody.
    pattern:
      /(?:(?<![\w.~)}-])\/(?:Users|home)|\b[a-z]:\\{1,2}Users)[/\\]{1,2}([\p{L}\p{M}\p{N}_.-]+)/giu,
    real: (m) => !placeholder.test(m[1]!),
  },
  { kind: "личный путь", pattern: /\/var\/folders\/\w+\/|(?<!\w)-Users-\w+-/g },
  {
    kind: "адрес почты",
    pattern: /(?<![\w.+-])[\w.+-]+@((?:[a-z\d-]+\.)+[a-z]{2,})\b/gi,
    real: (m) =>
      // A password inside a link is the next rule's finding.
      !/:\/\/[^\s/]*$/.test(
        m.input.slice(Math.max(0, m.index - 300), m.index),
      ) &&
      // SCP-style Git remotes use a colon before the repository path.
      !(
        /^git@/i.test(m[0]) &&
        /^:[^\s/]+\//.test(m.input.slice(m.index + m[0].length))
      ) &&
      !example.test(m[1]!) &&
      !/^no-?reply@/i.test(m[0]) &&
      !/\.(?:png|webp|jpe?g|svg|gif|m?[jt]s|md)$/i.test(m[1]!),
  },
  {
    kind: "сетевой адрес",
    pattern: /(?<!\d|\d\.)\d{1,3}(?:\.\d{1,3}){3}(?!\d|\.\d)/g,
    real: (m) => network(m[0]),
  },
  {
    kind: "сетевой адрес",
    pattern: /https?:\/\/[^\s/"'<>]+\.(?:local|lan|internal|ts\.net)\b/gi,
  },
  {
    kind: "личная ссылка",
    pattern: /https?:\/\/[^\s/:@"'<>${}]+:[^\s/@"'<>${}]+@/gi,
  },
  {
    kind: "личная ссылка",
    pattern:
      /\/offers\/+[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|\bt\.me\/(?:\+|joinchat\/)[\w-]{8,}/gi,
  },
  { kind: "ключ доступа", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  {
    kind: "ключ доступа",
    pattern:
      /\b(?:gh[opsur]_\w{30,}|github_pat_\w{30,}|sk-[\w-]{20,}|xox[abprs]-[\w-]{10,}|AKIA[A-Z\d]{16}|AIza[\w-]{35}|cl[a-z]_[\w-]{43}|\d{8,10}:[\w-]{35}|eyJ[\w-]{8,512}\.eyJ[\w-]{8,4096}\.[\w-]+)/g,
  },
  {
    kind: "ключ доступа",
    pattern:
      /(?:api[_-]?key|secret|token|passw(?:or)?d)["']?\s*[:=]\s*["']?([\w+/=-]{20,})/gi,
    real: (m) =>
      /\d/.test(m[1]!) &&
      /[a-z]/i.test(m[1]!) &&
      !/example|sample|test|your|xxx/i.test(m[1]!),
  },
];

// A key or network address can itself be a syntactically valid identifier
// or filename. Even labels in a diagnostic must not reproduce one.
export function diagnosticLabel(text: string) {
  return rules.reduce(
    (label, rule) => label.replace(rule.pattern, "«скрыто»"),
    text,
  );
}

type Visit = (text: string, place: string) => void;
/** Matches come in order, so the lines are counted once for a whole text. */
function lines(text: string, place: string) {
  let line = 1;
  let passed = 0;
  return (index: number) => {
    for (; passed < index; passed++) if (text[passed] === "\n") line++;
    return `${place}, строка ${line}`;
  };
}

// Every text of an edition with its place, the contents of files included.
function everyText(bundle: ClubBundle, visit: Visit) {
  function walk(value: unknown, place: string) {
    if (typeof value === "string") visit(value, place);
    else if (Array.isArray(value))
      value.forEach((item: unknown, index) => {
        const id =
          item && typeof item === "object" && "id" in item ? item.id : index;
        walk(item, `${place}[${diagnosticLabel(String(id))}]`);
      });
    else if (value && typeof value === "object")
      for (const [key, item] of Object.entries(value))
        walk(item, place ? place + "." + key : key);
  }
  const { components, showcase, ...rest } = bundle;
  walk(rest, "");
  for (const { files, ...component } of components) {
    const place = `components[${diagnosticLabel(component.id)}]`;
    walk(component, place);
    for (const file of files) {
      walk(file.path, `${place}.files.path`);
      visit(file.data, `${place}, файл ${diagnosticLabel(file.path)}`);
    }
  }
  if (showcase) {
    const images = showcase.images?.map(({ id, alt }) => ({ id, alt }));
    walk({ ...showcase, images }, "showcase");
  }
}

/** Paths, addresses and keys of a person in any text of an edition, by place. */
export function personalData(bundle: ClubBundle): Finding[] {
  const findings: Finding[] = [];
  everyText(bundle, (text, place) => {
    // Check query and fragment credentials with the same rules as copied text.
    const lineAt = lines(text, place);
    for (const match of text.matchAll(/[^\s<>"`]+/g)) {
      const [word] = match;
      if (
        /[?#]/.test(word) &&
        word.includes("=") &&
        withoutPersonalLinks(word) !== word
      )
        findings.push({ place: lineAt(match.index), kind: "личная ссылка" });
    }
    for (const { kind, pattern, real } of rules) {
      const at = lines(text, place);
      for (const match of text.matchAll(pattern))
        if (!real || real(match))
          findings.push({ place: at(match.index), kind });
    }
  });
  return findings;
}

/** What no rule can judge: a person reads these before the edition leaves. */
export function mentions(bundle: ClubBundle) {
  const paths = new Map<string, string[]>();
  const links = new Map<string, string[]>();
  const collect = (
    found: Map<string, string[]>,
    pattern: RegExp,
    text: string,
    place: string,
  ) => {
    const at = lines(text, place);
    for (const match of text.matchAll(pattern)) {
      // Keep balanced parentheses in URLs, discard the Markdown delimiter.
      const raw = match[0];
      let end = raw.length;
      let extra =
        (raw.match(/\)/g)?.length ?? 0) - (raw.match(/\(/g)?.length ?? 0);
      while (end > 0) {
        const c = raw[end - 1]!;
        if (c === ")" && extra > 0) extra--;
        else if (!/[.,:;!?]/.test(c)) break;
        end--;
      }
      const value = raw.slice(0, end);
      const places = found.get(value) ?? [];
      places.push(at(match.index));
      found.set(value, places);
    }
  };
  everyText(bundle, (text, place) => {
    collect(paths, /(?<![\w/~])~\/[^\s"'`<>()[\]{},;|]*/g, text, place);
    collect(links, /https?:\/\/[^\s"'`<>[\]{}|\\]+/gi, text, place);
  });
  return { paths, links };
}
