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
const rules: {
  kind: string;
  pattern: RegExp;
  real?: (match: RegExpExecArray) => boolean;
}[] = [
  {
    kind: "личный путь",
    // From the root of a disk: «~/work/home/notes» names nobody.
    pattern:
      /(?:(?<![\w.~)}-])\/(?:Users|home)|\b[a-z]:\\{1,2}Users)[/\\]{1,2}([\w.-]+)/gi,
    real: (m) => !placeholder.test(m[1]!),
  },
  { kind: "личный путь", pattern: /\/var\/folders\/\w+\/|(?<!\w)-Users-\w+-/g },
  {
    kind: "адрес почты",
    // A password inside a link is the next rule's finding.
    pattern: /(?<!:\/\/[^\s/]*)[\w.+-]+@((?:[a-z\d-]+\.)+[a-z]{2,})\b(?!:)/gi,
    real: (m) =>
      !example.test(m[1]!) &&
      !/^no-?reply@/i.test(m[0]) &&
      !/\.(?:png|webp|jpe?g|svg|gif|m?[jt]s|md)$/i.test(m[1]!),
  },
  {
    kind: "сетевой адрес",
    pattern: /(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?![\d.])/g,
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
      /\b(?:gh[opsur]_\w{30,}|github_pat_\w{30,}|sk-[\w-]{20,}|xox[abprs]-[\w-]{10,}|AKIA[A-Z\d]{16}|AIza[\w-]{35}|cl[a-z]_[\w-]{43}|\d{8,10}:[\w-]{35}|eyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]+)/g,
  },
  {
    kind: "ключ доступа",
    pattern:
      /(?:api[_-]?key|secret|token|passw(?:or)?d)["']?\s*[:=]\s*["']([\w+/=-]{20,})["']/gi,
    real: (m) =>
      /\d/.test(m[1]!) &&
      /[a-z]/i.test(m[1]!) &&
      !/example|sample|test|your|xxx/i.test(m[1]!),
  },
];

function scan(text: string, place: string, findings: Finding[]) {
  for (const { kind, pattern, real } of rules)
    for (const match of text.matchAll(pattern)) {
      if (real && !real(match)) continue;
      const line = text.slice(0, match.index).split("\n").length;
      findings.push({ place: `${place}, строка ${line}`, kind });
    }
}

/** Paths, addresses and keys of a person in any text of an edition, by place. */
export function personalData(bundle: ClubBundle): Finding[] {
  const findings: Finding[] = [];
  function walk(value: unknown, place: string) {
    if (typeof value === "string") scan(value, place, findings);
    else if (Array.isArray(value))
      value.forEach((item: unknown, index) => {
        const id =
          item && typeof item === "object" && "id" in item ? item.id : index;
        walk(item, `${place}[${String(id)}]`);
      });
    else if (value && typeof value === "object")
      for (const [key, item] of Object.entries(value))
        walk(item, place ? place + "." + key : key);
  }
  const { components, showcase, ...rest } = bundle;
  walk(rest, "");
  for (const { files, ...component } of components) {
    const place = `components[${component.id}]`;
    walk(component, place);
    for (const file of files) {
      walk(file.path, `${place}.files.path`);
      scan(file.data, `${place}, файл ${file.path}`, findings);
    }
  }
  if (showcase) {
    const images = showcase.images?.map(({ id, alt }) => ({ id, alt }));
    walk({ ...showcase, images }, "showcase");
  }
  return findings;
}
