import { row } from "./course-cards.js";

// The author's own pages, listed in the cabinet.
export const authorLinks = () =>
  `<div class="rows">${row({ title: "Раздел автора", route: "/author" })}</div>`;
