import assert from "node:assert/strict";
import test from "node:test";
import { lessonMarkdown } from "../apps/web/lesson-markdown.js";

await test("reader keeps anchors, tables, code, callouts and exercise feedback", () => {
  const page = lessonMarkdown(
    [
      "## Один шаг",
      "[К шагу](#один-шаг)",
      "",
      "> [!tip]- Подсказка",
      "> Открой таблицу.",
      "",
      "| Имя | Значение |",
      "| --- | --- |",
      "| A | 1 |",
      "",
      "```ts",
      "const value = '<tag>';",
      "```",
      "",
      "```quiz",
      "question: Выбери ответ",
      "options:",
      "  - id: first",
      "    text: Первый",
      "    correct: true",
      "    explanation: Объяснение",
      "```",
    ].join("\n"),
  );
  assert.match(page, /id="один-шаг"/);
  assert.match(page, /<a href="#/);
  assert.match(page, /<details class="callout"><summary>Подсказка/);
  assert.match(page, /<table>/);
  assert.match(page, /&lt;tag&gt;/);
  assert.match(page, /<summary>Первый<\/summary>/);
  assert.match(page, /Верно\.<\/strong> Объяснение/);
});

await test("matching rows have distinct radio groups and one deferred check", () => {
  const page = lessonMarkdown(
    [
      "```match",
      "question: Подбери пары",
      "choices: [{id: one, text: Один}, {id: two, text: Два}]",
      "rows:",
      "  - {id: a, text: Первая строка, answer: one, explanation: Первый ответ}",
      "  - {id: b, text: Вторая строка, answer: two, explanation: Второй ответ}",
      "```",
    ].join("\n"),
  );
  const names = [...page.matchAll(/type="radio" name="([^"]+)"/g)].map(
    (hit) => hit[1],
  );
  assert.equal(names.length, 4);
  assert.equal(new Set(names).size, 2);
  assert.equal(page.match(/data-explanation hidden/g)?.length, 2);
  assert.equal(page.match(/data-check-match disabled/g)?.length, 1);
});
