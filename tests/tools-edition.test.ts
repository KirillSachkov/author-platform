import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as path } from "node:path";
import test from "node:test";
import {
  clubBundle,
  clubBundleBytes,
  libraryOverview,
  projectClubBundle,
  systemChoice,
  type ClubBundle,
} from "../packages/contracts/club-library.js";
import {
  overview,
  prepareClubDelivery,
  verifiedClubBundle,
} from "../apps/server/modules/catalogue/club-library-bundle.js";
import {
  mentions,
  personalData,
} from "../apps/server/modules/catalogue/edition-privacy.js";

const source = readFileSync("tests/fixtures/tools-edition.json", "utf8");
const edition = () => verifiedClubBundle.parse(JSON.parse(source));
type Entries = NonNullable<ClubBundle["showcase"]>["entries"];
type Entry<K extends Entries[number]["kind"]> = Extract<
  Entries[number],
  { kind: K }
>;
const entry = <K extends Entries[number]["kind"]>(
  bundle: ClubBundle,
  kind: K,
  id?: string,
) =>
  bundle.showcase!.entries.find(
    (e): e is Entry<K> => e.kind === kind && (!id || e.id === id),
  )!;

await test("a showcase changes neither the bytes nor the digest of a delivery", () => {
  const plain = edition();
  delete plain.showcase;
  for (const choice of [
    { whole: true },
    { components: ["report"] },
    { collectionId: "notes" },
    { componentId: "report", optional: ["draw-chart"] },
  ]) {
    const shown = prepareClubDelivery(edition(), choice, true)!;
    const before = prepareClubDelivery(plain, choice, true)!;
    assert.equal(shown.body, before.body);
    assert.equal(shown.sha256, before.sha256);
    assert.equal(shown.bundle.showcase, undefined);
  }
  // The strict view of an older member reply has no place for the new field.
  assert.ok(libraryOverview.safeParse(overview(edition())).success);
});

await test("several parts of the system make one exact choice and keep requirements", () => {
  const bundle = edition();
  const choice = systemChoice(bundle, ["language", "weekly-report"]);
  const received = projectClubBundle(bundle, choice).components.map(
    (c) => c.id,
  );
  assert.deepEqual(received, [
    "week",
    "start-here",
    "report",
    "report-lead",
    "collect-notes",
    "group-topics",
    "check-facts",
    "name-topics",
    "spelling",
    "sheet-viewer",
  ]);
  // On the diagram, but by choice only. In a part that was not chosen.
  assert.ok(!received.includes("draw-chart"));
  assert.ok(!received.includes("agenda-file"));
  for (const parts of [[], ["notes", "notes"], ["missing"]])
    assert.throws(() => systemChoice(bundle, parts));
  delete bundle.showcase;
  assert.throws(() => systemChoice(bundle, ["notes"]));
});

await test("the showcase names only what the edition has, and every refusal says where", () => {
  const refused: [string, (b: ClubBundle) => void, RegExp][] = [
    [
      "a component without a kind",
      (b) => b.showcase!.entries.pop(),
      /Не указан вид компонента agenda-file/,
    ],
    [
      "an entry without a component",
      (b) => (entry(b, "service").id = "missing"),
      /Нет компонента missing/,
    ],
    [
      "one component twice",
      (b) => b.showcase!.entries.push(entry(b, "service")),
      /Повтор компонента/,
    ],
    [
      "a second system",
      (b) => b.showcase!.entries.push({ ...entry(b, "system"), id: "report" }),
      /Система в издании одна/,
    ],
    [
      "a part without a collection",
      (b) => (entry(b, "system").parts[0]!.collectionId = "missing"),
      /Нет подборки missing/,
    ],
    [
      "a service component in a part",
      (b) => b.collections![0]!.components.push("start-here"),
      /Вид компонента start-here здесь не подходит/,
    ],
    [
      "a member that the pipeline does not deliver",
      (b) => entry(b, "pipeline").members.push("spelling"),
      /Скилл spelling не связан с пайплайном/,
    ],
    [
      "a step outside the pipeline",
      (b) =>
        entry(b, "pipeline").flow.steps.push({ componentId: "sheet-viewer" }),
      /Шаг sheet-viewer не входит в пайплайн/,
    ],
    [
      "a node drawn twice",
      (b) =>
        entry(b, "pipeline").flow.steps.push({ componentId: "collect-notes" }),
      /Повтор на схеме/,
    ],
    [
      "a skill that calls itself",
      (b) => entry(b, "skill", "group-topics").calls!.push("group-topics"),
      /Вызов самого себя/,
    ],
    [
      "a skill without a text and a source",
      (b) => delete entry(b, "skill", "spelling").repository,
      /У скилла spelling нет ни текста, ни внешнего источника/,
    ],
    [
      "a text that is not among the files",
      (b) => entry(b, "skill", "check-facts").text!.push("missing.md"),
      /Нет файла в компоненте/,
    ],
    [
      "a program without a link",
      (b) => {
        delete entry(b, "program").repository;
        delete entry(b, "program").website;
      },
      /нет внешней ссылки/,
    ],
    [
      "a highlight that is not in the file",
      (b) => entry(b, "file").highlight!.push("другое"),
      /Выделенного текста нет в файле/,
    ],
    [
      "an unknown picture",
      (b) => (entry(b, "program").imageId = "missing"),
      /Нет картинки missing/,
    ],
    [
      "a service component on the home page",
      (b) => b.showcase!.featured!.home!.push("start-here"),
      /Вид компонента start-here здесь не подходит/,
    ],
    [
      "a file to begin with that nobody brings",
      (b) => (b.showcase!.manual!.path = "INSTALL.md"),
      /Нет такого файла у компонента/,
    ],
    [
      "a retired address that is in use",
      (b) => (b.showcase!.retired![0]!.id = "report"),
      /Адрес report занят/,
    ],
    [
      "a retired address without a way out",
      (b) => {
        delete b.showcase!.retired![1]!.components;
      },
      /Для адреса old-summary нужен хотя бы один вариант/,
    ],
    [
      "a retired address that leads to an unknown part",
      (b) => (b.showcase!.retired![0]!.parts = ["missing"]),
      /Нет части системы missing/,
    ],
  ];
  for (const [name, change, message] of refused) {
    const bundle = edition();
    change(bundle);
    const { error } = clubBundle.safeParse(bundle);
    assert.ok(error, name);
    assert.ok(
      error.issues.some(
        (issue) => issue.path[0] === "showcase" && message.test(issue.message),
      ),
      name + " → " + error.issues.map((issue) => issue.message).join("; "),
    );
  }
});

await test("fields belong to their kind and markup has no way in", () => {
  const patch = (kind: Entries[number]["kind"], extra: object) => {
    const bundle = edition();
    Object.assign(entry(bundle, kind), extra);
    return clubBundle.safeParse(bundle).success;
  };
  assert.ok(patch("program", { needs: "Python" }));
  for (const kind of ["system", "pipeline", "skill", "file"] as const)
    assert.ok(!patch(kind, { needs: "Python" }), kind);
  assert.ok(!patch("service", { summary: "Карточка" }));
  assert.ok(!patch("skill", { repository: "javascript:alert(1)" }));
  assert.ok(!patch("skill", { icon: { glyph: "<svg>" } }));
  const scene = (block: object) => ({
    scene: {
      before: { caption: "Было", block },
      after: { caption: "Стало", block: { type: "graph" } },
    },
  });
  assert.ok(patch("skill", scene({ type: "say", text: "<b>Текст</b>" })));
  assert.ok(!patch("skill", scene({ type: "html", text: "<b>Текст</b>" })));
  assert.ok(!patch("skill", scene({ type: "say", text: "А", html: "Б" })));
});

await test("the showcase has its own limit beside the limit of a delivery", () => {
  const bundle = edition();
  const file = bundle.components[0]!.files[0]!;
  const { showcase, ...delivered } = bundle;
  const room = clubBundleBytes - Buffer.byteLength(JSON.stringify(delivered));
  // Files are limited one by one, so spread the filler over several.
  for (let left = room, n = 0; left > 0; n++) {
    const wrapper = Buffer.byteLength(
      JSON.stringify({ path: "fill/" + n, data: "", sha256: file.sha256 }) +
        ",",
    );
    const size = Math.min(left - wrapper, 120 * 1024);
    bundle.components[0]!.files.push({
      path: "fill/" + n,
      data: "x".repeat(size),
      sha256: file.sha256,
    });
    left -= wrapper + size;
  }
  assert.ok(showcase);
  assert.ok(clubBundle.safeParse(bundle).success);
  file.data += "x";
  assert.ok(!clubBundle.safeParse(bundle).success);

  const heavy = edition();
  const image = heavy.showcase!.images![0]!;
  for (let n = 0; n < 5; n++)
    heavy.showcase!.images!.push({
      ...image,
      id: "fill-" + n,
      data: "A".repeat(128 * 1024),
    });
  const { error } = clubBundle.safeParse(heavy);
  assert.deepEqual(
    error?.issues.map((issue) => issue.message),
    ["Слишком большая витрина"],
  );
});

await test("a picture is a still WebP of the stated size without metadata", () => {
  const messages = (
    change: (image: { data: string; width: number }) => void,
  ) => {
    const bundle = edition();
    change(bundle.showcase!.images![0]!);
    const { error } = verifiedClubBundle.safeParse(bundle);
    return error?.issues.map((issue) => issue.message).join() ?? "";
  };
  assert.equal(
    messages(() => undefined),
    "",
  );
  assert.match(
    messages((i) => (i.width += 1)),
    /Размер картинки/,
  );
  assert.match(
    messages((i) => (i.data = Buffer.from("<svg/>").toString("base64"))),
    /не похожа на WebP/,
  );
  assert.match(
    messages((i) => {
      const bytes = Buffer.from(i.data, "base64");
      const note = Buffer.from("EXIF\x04\0\0\0home", "latin1");
      const marked = Buffer.concat([bytes, note]);
      marked.writeUInt32LE(marked.length - 8, 4);
      i.data = marked.toString("base64");
    }),
    /метаданные/,
  );
});

await test("personal paths, addresses and keys are found by place, in texts and files", () => {
  assert.deepEqual(personalData(edition()), []);
  // Assembled here so that the repository itself holds no such value.
  const join = (...parts: string[]) => parts.join("");
  const cases: [string, string][] = [
    [join("/Us", "ers/ivanov/work"), "личный путь"],
    [join("/Us", "ers/Иванов/work"), "личный путь"],
    [join("API_KEY=", "q7".repeat(12)), "ключ доступа"],
    [join("https://example.org/doc?", "token=abc"), "личная ссылка"],
    [join("C:\\Us", "ers\\ivanov\\work"), "личный путь"],
    [join("file:///ho", "me/ivanov/.config"), "личный путь"],
    [join("ivanov", "@", "mail.ru"), "адрес почты"],
    [join("ivanov", "@", "mail.ru: напиши"), "адрес почты"],
    [join("(ivanov", "@", "mail.ru)."), "адрес почты"],
    [join("ivanov", "@", "mail.ru…"), "адрес почты"],
    [join("ivanov", "@", "mail.ru:443"), "адрес почты"],
    [join("192.168", ".1.20."), "сетевой адрес"],
    [join("192.168", ".1.20..."), "сетевой адрес"],
    [join("[192.168", ".1.20]:9000"), "сетевой адрес"],
    [join("192.168", ".1.20"), "сетевой адрес"],
    [join("https://nas", ".local/files"), "сетевой адрес"],
    [join("https://ivanov:", "pa55", "@host.ru/"), "личная ссылка"],
    [join("https://t.me/", "+AbCdEf123456"), "личная ссылка"],
    [join("gh", "p_", "a1".repeat(18)), "ключ доступа"],
    [join("-----BEGIN ", "PRIVATE KEY-----"), "ключ доступа"],
    [join("api_key = '", "q7".repeat(12), "'"), "ключ доступа"],
  ];
  for (const [value, kind] of cases) {
    const inFile = edition();
    inFile.components[3]!.files[0]!.data += "ещё\n" + value + "\n";
    const line = inFile.components[3]!.files[0]!.data.split("\n").length - 1;
    const found = personalData(inFile);
    assert.deepEqual(
      found,
      [
        {
          place: `components[report-lead], файл skills/report-lead/SKILL.md, строка ${line}`,
          kind,
        },
      ],
      kind,
    );
    assert.ok(!JSON.stringify(found).includes(value));
    const inScene = edition();
    entry(inScene, "skill", "check-facts").summary = "Текст " + value;
    assert.deepEqual(personalData(inScene), [
      { place: "showcase.entries[check-facts].summary, строка 1", kind },
    ]);
  }
  for (const value of [
    "~/work/notes",
    "~/work/home/notes",
    "/Users/<имя>/notes",
    "/home/user/notes",
    "name@example.com",
    "name@example.org: описание.",
    "name@example.com... конец",
    "192.0.2.10.",
    "127.0.0.1:8000",
    "1.2.3.4.5",
    "256.168.10.1.",
    "git@github.com:example/notes.git",
    "http://127.0.0.1:3000",
    "icon@2x.png",
    'token = "your-token-goes-here-123"',
    "settings.local.json",
  ]) {
    const bundle = edition();
    bundle.components[3]!.files[0]!.data += value;
    assert.deepEqual(personalData(bundle), [], value);
  }
});

await test("a text of the greatest size is checked at once, whatever it repeats", () => {
  for (const unit of [
    "x",
    "a.",
    "a,",
    "eyJ-",
    "a@",
    "a@b.",
    "http://",
    "token ",
    "-----BEGIN ",
    "/home/",
    "~/",
    "1.",
    "\n",
  ]) {
    const bundle = edition();
    bundle.components[0]!.files[0]!.data = unit.repeat(
      Math.floor((128 * 1024) / unit.length),
    );
    const started = performance.now();
    personalData(bundle);
    mentions(bundle);
    const spent = performance.now() - started;
    assert.ok(spent < 1500, `${JSON.stringify(unit)}: ${Math.round(spent)} мс`);
  }
});

await test("the example carries the digests of its own files", () => {
  for (const c of edition().components)
    for (const f of c.files)
      assert.equal(createHash("sha256").update(f.data).digest("hex"), f.sha256);
  const bundle = edition();
  bundle.components[0]!.files[0]!.data += "x";
  assert.ok(!verifiedClubBundle.safeParse(bundle).success);
});

await test("the check command accepts the example and names the place of a refusal, not the value", () => {
  const run = (file: string) =>
    spawnSync(process.execPath, ["tools/checks/edition.mjs", file], {
      encoding: "utf8",
    });
  const good = run("tests/fixtures/tools-edition.json");
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /Часть «Язык» с зависимостями – week, start-here/);
  const folder = mkdtempSync(path(tmpdir(), "edition-"));
  try {
    const file = path(folder, "edition.json");
    const address = ["ivanov", "mail.ru"].join("@");
    const leak = edition();
    entry(leak, "program").needs = address;
    writeFileSync(file, JSON.stringify(leak));
    const private_ = run(file);
    assert.equal(private_.status, 1);
    assert.match(
      private_.stderr,
      /showcase\.entries\[sheet-viewer\]\.needs, строка 1: адрес почты/,
    );
    assert.ok(!(private_.stderr + private_.stdout).includes(address));
    const badPath = ["/Us", "ers/ivanov/private.md"].join("");
    const invalid = edition();
    entry(invalid, "skill", "check-facts").text = [badPath];
    writeFileSync(file, JSON.stringify(invalid));
    const wrongFile = run(file);
    assert.equal(wrongFile.status, 1);
    assert.match(wrongFile.stderr, /showcase\.entries\[check-facts\]\.text/);
    assert.ok(!wrongFile.stderr.includes(badPath));
    const privateLink = "https://example.org/doc?token=hidden-value";
    const badIds = edition();
    entry(badIds, "skill").id = badPath;
    entry(badIds, "program").imageId = privateLink;
    entry(badIds, "program").website = "file://" + badPath;
    entry(badIds, "pipeline").members.push(address);
    entry(badIds, "pipeline").flow.lead = privateLink;
    entry(badIds, "system").parts[0]!.collectionId = address;
    badIds.showcase!.featured = { home: [badPath], catalogue: [privateLink] };
    badIds.showcase!.retired![0]!.parts = [address];
    badIds.components[0]!.id = privateLink;
    writeFileSync(file, JSON.stringify(badIds));
    const rejected = run(file);
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /entries\[\d+\]\.id/);
    assert.match(rejected.stderr, /featured\.home/);
    assert.doesNotMatch(
      rejected.stdout + rejected.stderr,
      /ivanov|hidden-value/,
    );
    // Some secrets fit even the slug grammar. They must not be printed as
    // either a reference in the message or the name of the offending row.
    const key = "sk-" + "a1".repeat(12);
    const credential = edition();
    entry(credential, "service").id = key;
    writeFileSync(file, JSON.stringify(credential));
    const keyError = run(file);
    assert.equal(keyError.status, 1);
    assert.ok(!(keyError.stderr + keyError.stdout).includes(key));
    const broken = edition();
    entry(broken, "skill", "check-facts").calls = ["missing"];
    writeFileSync(file, JSON.stringify(broken));
    const refused = run(file);
    assert.equal(refused.status, 1);
    assert.match(
      refused.stderr,
      /showcase\.entries\[check-facts\]\.calls: Нет компонента missing/,
    );
  } finally {
    rmSync(folder, { recursive: true });
  }
});
