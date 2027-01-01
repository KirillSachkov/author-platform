import MarkdownIt from "markdown-it";
import { escapeHtml as h } from "./html.js";

// A file of the library is read, not followed: links and pictures of the
// original lead to neighbours that a page does not have.
const md = new MarkdownIt({ html: false, linkify: false });
md.disable(["image"]);
md.validateLink = (url) => /^https:\/\//i.test(url);
md.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  tokens[index]!.attrSet("target", "_blank");
  tokens[index]!.attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, index, options);
};
// The page has its own headings. Those of a file go below them.
md.renderer.rules.heading_open = () => "<h4>";
md.renderer.rules.heading_close = () => "</h4>";

const code = (text: string) => `<pre tabindex="0">${h(text)}</pre>`;
export function fileText(path: string, text: string) {
  if (!/\.(?:md|markdown)$/i.test(path)) return code(text);
  const [all, front] =
    /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text) ?? [];
  return (
    (front ? `<pre class="tl-fm" tabindex="0">${h(front)}</pre>` : "") +
    md.render(all ? text.slice(all.length) : text)
  );
}

/** A file with the places to replace marked. The text itself stays as it is. */
export function exampleText(text: string, highlight: string[] = []) {
  const ranges: [number, number][] = [];
  for (const part of highlight)
    for (let at = text.indexOf(part); at >= 0;) {
      const end = at + part.length;
      if (!ranges.some(([from, to]) => at < to && end > from))
        ranges.push([at, end]);
      at = text.indexOf(part, end);
    }
  let result = "";
  let last = 0;
  for (const [from, to] of ranges.sort(([a], [b]) => a - b)) {
    result += h(text.slice(last, from)) + `<em>${h(text.slice(from, to))}</em>`;
    last = to;
  }
  return result + h(text.slice(last));
}
