// Gathers the comparisons of one revision into a matrix and a gallery.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  strict: false,
  options: {
    evidence: { type: "string" },
    revision: { type: "string" },
    out: { type: "string" },
  },
});
const folder = args.evidence;
const read = async (path) => JSON.parse(await readFile(path, "utf8"));
// A set is one summary or every one of its N shards. A missing shard fails the report.
async function summaries(set) {
  const names = (await readdir(join(folder, set))).filter((name) =>
    /^summary.*\.json$/.test(name),
  );
  const count = Number(names[0]?.match(/-of-(\d+)\.json$/)?.[1] ?? 1);
  const expected =
    count === 1
      ? ["summary.json"]
      : Array.from(
          { length: count },
          (_, i) => `summary-${i + 1}-of-${count}.json`,
        );
  if (names.sort().join() !== [...expected].sort().join())
    throw Error(`${set}: expected ${expected}, found ${names}`);
  const rows = (
    await Promise.all(expected.map((name) => read(join(folder, set, name))))
  ).flat();
  if (!rows.length) throw Error(`${set}: no screens were compared`);
  return rows;
}
const agreed = await read(new URL("./differences.json", import.meta.url));
const sets = [
  ["learner", "Ученик и участник клуба"],
  ["buyer", "Вход, покупка, кабинет, подписка"],
  ["author", "Режим автора"],
  ["admin", "Кабинет управления"],
];
await mkdir(args.out, { recursive: true });
const lines = [];
const cards = [];
const failures = [];
const h = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
lines.push(
  "# Сравнение с принятым дизайном",
  "",
  `Проверенная ревизия \`${args.revision}\`. Дата ${new Date().toISOString().slice(0, 10)}. Данные синтетические, провайдеры управляемые.`,
  "",
);
lines.push(
  "В каждой паре слева эталон (макет или принятая ревизия из accepted-layouts.json), в центре приложение, справа разница. Роль, наполнение, состояние, тема, размер окна, масштаб и шрифты одинаковы, масок нет. Макет получает данные платформы, подготовка каждого экрана видна в `tests/design/cases*.mjs`. Порог 0,1 у pixelmatch отсекает сглаживание. Ячейка показывает долю отличающихся точек в процентах: светлая / тёмная тема.",
  "",
  "Для трёх экранов #159 сохранены обе пары. Ссылка «До дополнения» ведёт к сравнению с исходной принятой сборкой. Вторая пара содержит предложенные тексты и действия из отдельного макета. Приложение на обоих снимках одно и то же. Порог для дополненного макета прежний.",
  "",
);
for (const [set, title] of sets) {
  const rows = await summaries(set);
  const widths = [...new Set(rows.map((r) => r.width))].sort((a, b) => a - b);
  const screens = [...new Map(rows.map((r) => [r.screen, r]))];
  lines.push(
    `## ${title}`,
    "",
    `| Экран | Маршрут | Макет | Роль | ${widths.join(" | ")} | Согласованное отличие |`,
    `|${" --- |".repeat(5 + widths.length)}`,
  );
  for (const [screen, first] of screens) {
    const own = rows.filter((r) => r.screen === screen);
    const rule = agreed.screens[screen];
    const cell = (width) => {
      const at = own.filter((r) => r.width === width);
      return at.length
        ? at.map((r) => (r.error ? "ошибка" : r.percent)).join(" / ")
        : "";
    };
    for (const r of own) {
      const limit =
        r.reference && r.reference !== "canvas"
          ? agreed.noise
          : (rule?.limit ?? agreed.noise);
      if (r.error || r.percent > limit)
        failures.push(
          `${r.name}: ${r.error ?? r.percent + "% при допустимых " + limit + "%"}`,
        );
      const original = r.original
        ? ` · <a href="../${set}/${r.name}-original.png">До дополнения (${r.original.percent}%)</a>`
        : "";
      cards.push(
        `<figure id="${r.name}"><figcaption>${h(r.name)} · ${h(r.reference ?? "canvas")}${original} · ${r.error ? h(r.error) : r.percent + "%"}</figcaption><a href="../${set}/${r.name}.png"><img loading="lazy" src="../${set}/${r.name}.png"></a></figure>`,
      );
    }
    lines.push(
      `| ${screen} | \`${first.route}\` | ${first.board ?? "App"} | ${first.role} | ${widths.map(cell).join(" | ")} | ${rule ? rule.text : "нет"} |`,
    );
  }
  lines.push("");
}
const { motions: motion, journeys } = await read(
  join(folder, "motion", "motion.json"),
);
lines.push(
  "## Движение",
  "",
  "Имя, длительность, задержка, кривая и число повторов сравниваются как данные. Кадры сняты в одни и те же моменты, в ячейке число отличающихся точек.",
  "",
  "| Движение | Действие | Совпали параметры | Кадры, мс = точки | prefers-reduced-motion |",
  "| --- | --- | --- | --- | --- |",
);
for (const m of motion) {
  for (const f of m.frames)
    if (f.percent > agreed.motionNoise)
      failures.push(`движение ${m.name}: кадр ${f.time} мс, ${f.percent}%`);
  if (m.error || !m.equal || !m.reduced?.equal)
    failures.push(`движение ${m.name}: ${m.error ?? "параметры отличаются"}`);
  lines.push(
    `| ${m.name} | ${m.action} | ${m.equal ? "да" : "нет"} | ${m.frames.map((f) => `${f.time} = ${f.changed}`).join(", ")} | ${m.reduced?.equal ? "движения нет" : "отличается"} |`,
  );
  if (m.image)
    cards.push(
      `<figure><figcaption>${m.name} · ${h(m.reference ?? "canvas")}: ${h(m.action)} · кадры ${m.frames.map((f) => f.time + " мс").join(", ")}</figcaption><a href="../motion/${m.image}"><img loading="lazy" src="../motion/${m.image}"></a></figure>`,
    );
}
lines.push(
  "",
  "Направление входа экрана после действия читателя:",
  "",
  ...journeys.map(
    (j) =>
      `- ${j.action}: ${j.actual}${j.equal ? "" : ", ожидалось " + j.expected}`,
  ),
);
if (!journeys.length) failures.push("направления входа не проверены");
for (const j of journeys)
  if (!j.equal) failures.push("направление входа: " + j.action);
lines.push(
  "",
  "## Функции макета без действующей функции платформы",
  "",
  "| Экран | Элемент | Основание |",
  "| --- | --- | --- |",
  ...agreed.functions.map(
    (f) => `| ${f.screen} | ${f.element} | ${f.reason} |`,
  ),
  "",
);
lines.push(
  "## Итог",
  "",
  failures.length
    ? failures.map((f) => "- " + f).join("\n")
    : "Расхождений сверх перечисленных нет.",
  "",
);
await writeFile(join(args.out, "report.md"), lines.join("\n"));
await writeFile(
  join(args.out, "index.html"),
  `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Сравнение с принятым дизайном</title><style>body{font:15px system-ui;margin:24px}img{max-width:100%;border:1px solid #bbb}figure{margin:0 0 28px}</style><h1>Сравнение с принятым дизайном</h1><p>${h(args.revision)}. Слева макет, в центре приложение, справа разница.</p>${cards.join("")}</html>`,
);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
