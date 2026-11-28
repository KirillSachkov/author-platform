import ts from "typescript";

export const suppressionRule = "platform/documented-suppressions";

export function lintSuppressionProblem(text) {
  if (/^(?:eslint\s|eslint-env\b|globals?\b)/u.test(text)) {
    return "Configure lint rules and globals in eslint.config.mjs.";
  }
  const disable = /^eslint-disable(?:-next-line|-line)?(?=\s|$)/u.exec(text);
  if (disable) {
    const [rules, reason] = text.slice(disable[0].length).split(/\s+--\s+/u, 2);
    if (!rules?.trim() || !reason?.trim() || rules.includes(suppressionRule)) {
      return "Name the disabled rule and give a reason after --.";
    }
  }
}

function commentRanges(source) {
  const comments = new Map();
  function collect(node) {
    if (node.kind === ts.SyntaxKind.JsxText) return;
    const ranges = [
      ...(ts.getLeadingCommentRanges(source.text, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(source.text, node.end) ?? []),
    ];
    for (const range of ranges) comments.set(range.pos, range);
    for (const child of node.getChildren(source)) collect(child);
  }
  collect(source);
  return comments.values();
}

export function checkSuppressions(source, report) {
  for (const range of commentRanges(source)) {
    const text = source.text
      .slice(
        range.pos + 2,
        range.end -
          (range.kind === ts.SyntaxKind.MultiLineCommentTrivia ? 2 : 0),
      )
      .trim();
    const line = source.getLineAndCharacterOfPosition(range.pos).line + 1;
    const lintProblem = lintSuppressionProblem(text);
    if (lintProblem) report("suppression", source.fileName, lintProblem, line);
    for (const row of text.split(/\r?\n/u)) {
      const directive =
        /^\s*\*?\s*@(ts-ignore|ts-nocheck|ts-expect-error)\b(.*)$/u.exec(row);
      if (!directive) continue;
      const [, name, reason] = directive;
      if (name !== "ts-expect-error" || !/^: \S.*$/u.test(reason)) {
        report(
          "suppression",
          source.fileName,
          `@${name} must be a documented @ts-expect-error: reason`,
          line,
        );
      }
    }
  }
}
