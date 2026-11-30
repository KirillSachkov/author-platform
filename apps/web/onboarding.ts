import { escapeHtml as h } from "./html.js";
export function onboarding(scope: string) {
  return `<section data-community="${h(scope)}"></section><p data-community-message role="status"></p><script type="module" src="/community.js"></script>`;
}
