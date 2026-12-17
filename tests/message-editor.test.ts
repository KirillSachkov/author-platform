import { test } from "node:test";
import assert from "node:assert/strict";
import {
  compose,
  splitMessage,
  mark,
} from "../packages/contracts/telegram-composer.js";
import { formatTelegram } from "../packages/contracts/telegram-format.js";

await test("the author can edit a formatted MCP draft as visible Unicode and save the exact link", () => {
  const original = {
    text: '🚀 <b>Тема</b> <a href="https://example.test/?a=1&amp;b=2">урока</a> <code>123</code>',
    format: "rich" as const,
  };
  const pieces = splitMessage(original);
  assert.deepEqual(pieces, [
    { text: "🚀 " },
    { text: "Тема", style: "b" },
    { text: " " },
    { text: "урока", style: "a", url: "https://example.test/?a=1&b=2" },
    { text: " " },
    { text: "123", style: "code" },
  ]);
  assert.deepEqual(compose(pieces), original);
  pieces[5]!.text = "390";
  const assigned = mark(pieces, 3, 7, "blockquote");
  assert.ok(assigned);
  assert.deepEqual(compose(assigned), {
    ...original,
    text: original.text
      .replace("<b>Тема</b>", "<blockquote>Тема</blockquote>")
      .replace("123", "390"),
  });
  assert.equal(mark(pieces, 1, 7, "b"), null);
  assert.equal(
    mark(pieces, 3, 7, "a", 'https://example.test/"><b>x</b>'),
    null,
  );
  assert.equal(mark(pieces, 3, 7, "a", "javascript:alert(1)"), null);
});
await test("literal markup stays literal when styling and clearing a selection", () => {
  const plain = { text: "<pre>5 &lt; 9</pre>" };
  assert.deepEqual(compose(splitMessage(plain)), plain);
  const styled = mark(splitMessage(plain), 0, plain.text.length, "pre");
  assert.ok(styled);
  const formatted = compose(styled);
  assert.equal(formatted?.format, "rich");
  assert.deepEqual(formatTelegram(formatted.text), {
    text: plain.text,
    entities: [{ type: "pre", offset: 0, length: plain.text.length }],
  });
  assert.deepEqual(compose(mark(styled, 0, plain.text.length, null)!), plain);
  assert.equal(compose([{ text: "a".repeat(3500), style: "b" }]), null);
});
await test("changing part of an existing style never invents nested markup or changes the words", () => {
  const existing = splitMessage({
    text: "<i>первая</i> часть",
    format: "rich",
  });
  const parts = mark(existing, 3, 10, "s");
  assert.ok(parts);
  assert.equal(compose(parts)?.text, "<i>пер</i><s>вая час</s>ть");
  assert.equal(mark(existing, 0, 0, "u"), null);
});

await test("the visual editor and MCP use the same normalized wire length for plain and rich messages", async () => {
  const { messageBody } =
    await import("../packages/contracts/communications.js");
  const plain = "я".repeat(3500);
  const rich = "п".repeat(3493);
  assert.deepEqual(
    compose([{ text: plain + "\n" }]),
    messageBody.parse({ text: plain + "\n" }),
  );
  assert.deepEqual(
    compose([{ text: rich, style: "b" }, { text: "\n" }]),
    messageBody.parse({ format: "rich", text: "<b>" + rich + "</b>\n" }),
  );
  assert.equal(compose([{ text: plain + "д" }]), null);
});
