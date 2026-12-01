// Placeholders drawn with the layout classes of the pages they stand for.
const block = (height: number, style = "") =>
  `<i style="height: ${height}px${style ? "; " + style : ""}"></i>`;
const times = (n: number, part: string) => part.repeat(n);
const title = block(40, "width: 220px; margin-bottom: 16px");
const card = (cover: number) =>
  `<div class="skcard">${block(cover)}${block(18, "width: 70%")}${block(12, "width: 40%")}</div>`;
const page = (body: string) => `<div class="page">${title}${body}</div>`;
const shapes = {
  home: page(
    `<div class="hgrid two"><div class="hm">${block(190)}${block(22, "width: 160px; margin: 32px 0 14px")}<div class="cshelf">${times(2, card(190))}</div></div><div class="hs">${block(230)}${block(22, "width: 160px; margin: 32px 0 14px")}${block(150)}</div></div>`,
  ),
  courses: page(
    `${block(48, "max-width: 420px")}<div class="ccards">${times(3, card(190))}</div>`,
  ),
  knowledge: page(
    `<div class="kgrid one"><div class="k-find">${block(48)}</div><div class="k-feed"><div class="count">${block(14, "width: 110px")}${block(14, "width: 140px")}</div><div class="feed">${times(6, card(150))}</div></div></div>`,
  ),
  account: page(
    `<div class="pgrid"><div>${times(3, block(72, "margin-bottom: 12px"))}</div><div>${times(3, block(72, "margin-bottom: 12px"))}</div></div>`,
  ),
};
export const skeletons = Object.entries(shapes)
  .map(
    ([key, body]) =>
      `<template data-skeleton-shape="${key}">${body}</template>`,
  )
  .join("");
