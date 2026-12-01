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
