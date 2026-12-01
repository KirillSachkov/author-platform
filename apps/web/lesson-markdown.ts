import MarkdownIt from "markdown-it";
import GithubSlugger from "github-slugger";
import { parse } from "yaml";
import { z } from "zod";

// Imported text is untrusted. Images and videos use the platform's protected blocks.
const md = new MarkdownIt({ html: false, linkify: false });
md.disable("image");
md.validateLink = (url) =>
  /^(?:https?:\/\/|#|\/lessons\/[\da-f-]{36}(?:#|$)|\/api\/v1\/lessons\/[\da-f-]{36}\/assets\/[\da-f-]{36}$)/i.test(
    url,
  );

const choice = z.object({ id: z.string(), text: z.string() });
const exercise = z.object({
  context: z.string().optional(),
  question: z.string(),
  "dont-know": z.string().optional(),
});
const quiz = exercise.extend({
  multiple: z.boolean().optional(),
  options: z.array(
    choice.extend({ explanation: z.string(), correct: z.boolean().optional() }),
  ),
});
const match = exercise.extend({
  mode: z.enum(["pairs", "groups"]).default("pairs"),
  choices: z.array(choice),
  rows: z.array(choice.extend({ answer: z.string(), explanation: z.string() })),
});

function answer(label: string, explanation: string, correct: boolean) {
  return `<details><summary>${md.renderInline(label)}</summary><p><strong>${correct ? "Верно." : "Попробуй ещё раз."}</strong> ${md.renderInline(explanation)}</p></details>`;
}

function renderExercise(source: string, kind: string) {
  let data: unknown;
  try {
    data = parse(source, { schema: "core", maxAliasCount: 0 });
  } catch {
    return;
  }
  let options: string;
  const parsed = kind === "quiz" ? quiz.safeParse(data) : match.safeParse(data);
  if (!parsed.success) return;
  const entry = parsed.data;
  if ("options" in entry && entry.multiple) {
    options = `<fieldset data-lesson-quiz><legend>Выбери все подходящие ответы</legend>${entry.options.map((o) => `<label><input type="checkbox" data-expected="${o.correct === true}"> ${md.renderInline(o.text)}</label><p hidden data-explanation>${md.renderInline(o.explanation)}</p>`).join("")}<button type="button" data-check-quiz>Проверить ответ</button><p aria-live="polite"></p></fieldset>`;
  } else if ("options" in entry) {
    options = entry.options
      .map((o) => answer(o.text, o.explanation, o.correct === true))
      .join("");
  } else {
    const rows = entry.rows.map((row) => {
      const group = crypto.randomUUID();
      const choices = entry.choices
        .map(
          (choice, index) =>
            `<label><input type="radio" name="${group}" value="${index}" data-expected="${choice.id === row.answer}"> ${md.renderInline(choice.text)}</label>`,
        )
        .join("");
      const expected = entry.choices.find((choice) => choice.id === row.answer);
      if (!expected) return;
      return `<fieldset><legend>${md.renderInline(row.text)}</legend>${choices}${entry.mode === "pairs" ? '<button type="button" data-clear-match disabled>Снять выбор</button>' : ""}<p data-explanation hidden><strong></strong> ${md.renderInline(expected.text)}. ${md.renderInline(row.explanation)}</p></fieldset>`;
    });
    if (rows.some((row) => !row)) return;
    options = `<div data-lesson-match="${entry.mode}">${rows.join("")}<button type="button" data-check-match disabled>Проверить пары</button><p aria-live="polite"></p></div>`;
  }
  const help = entry["dont-know"];
  return `<section class="lesson-exercise">${entry.context ? `<p>${md.renderInline(entry.context)}</p>` : ""}<h3>${md.renderInline(entry.question)}</h3>${options}${help ? `<details><summary>Не знаю</summary>${md.renderInline(help)}</details>` : ""}</section>`;
}
const fence = md.renderer.rules.fence!;
md.renderer.rules.fence = (tokens, index, options, env, renderer) => {
  const block = tokens[index]!;
  if (block.info === "quiz" || block.info === "match") {
    const html = renderExercise(block.content, block.info);
    if (html) return html;
  }
  return fence(tokens, index, options, env, renderer);
};

const termSuffix = / \{#(term-[a-z0-9-]+)\}$/;
export function lessonMarkdownRenderer(sources: string[]) {
  const slugger = new GithubSlugger();
  const documents = new Map(
    sources.map((source) => [source, md.parse(source, {})]),
  );
  const reserved = new Set<string>();
  for (const tokens of documents.values()) {
    for (const [i, token] of tokens.entries()) {
      if (token.type !== "heading_open") continue;
      const last = tokens[i + 1]?.children?.at(-1);
      const term = last?.type === "text" && termSuffix.exec(last.content)?.[1];
      if (term && !reserved.has(term)) reserved.add(slugger.slug(term));
    }
  }
  return (source: string) => {
    // Parsing creates mutable renderer tokens. Repeated blocks each need fresh anchors.
    const tokens = documents.get(source) ?? md.parse(source, {});
    documents.delete(source);
    for (const [i, token] of tokens.entries()) {
      if (token.type === "heading_open") {
        const children = tokens[i + 1]?.children;
        const label = children?.map((t) => t.content).join("") ?? "";
        const last = children?.at(-1);
        const term = last?.type === "text" && termSuffix.exec(last.content);
        if (term && last) {
          last.content = last.content.slice(0, -term[0].length);
          const id = term[1]!;
          token.attrSet("id", reserved.delete(id) ? id : slugger.slug(id));
        } else token.attrSet("id", slugger.slug(label));
      }
      if (token.type !== "blockquote_open") continue;
      const line = tokens[i + 2];
      if (line?.type !== "inline") continue;
      const callout = /^\[!([\w-]+)\]([+-]?)[\t ]*([^\n]*)(?:\n|$)/.exec(
        line.content,
      );
      if (!callout) continue;
      const closing = tokens.findIndex(
        (t, j) =>
          j > i && t.type === "blockquote_close" && t.level === token.level,
      );
      if (closing < 0) continue;
      const title = md.renderInline(callout[3] || callout[1]!);
      token.type = "html_block";
      token.content = callout[2]
        ? `<details class="callout"${callout[2] === "+" ? " open" : ""}><summary>${title}</summary>`
        : `<aside class="callout"><strong>${title}</strong>`;
      tokens[closing]!.type = "html_block";
      tokens[closing]!.content = callout[2] ? "</details>" : "</aside>";
      line.content = line.content.slice(callout[0].length);
      line.children = md.parseInline(line.content, {})[0]!.children;
    }
    return md.renderer.render(tokens, md.options, {});
  };
}
export function lessonMarkdown(source: string) {
  return lessonMarkdownRenderer([source])(source);
}
