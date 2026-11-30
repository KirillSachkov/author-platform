export const cabinetHead =
  '<link rel="stylesheet" href="/cabinet.css"><script type="module" src="/cabinet-theme.js"></script>';

const sections = [
  { label: "Главная", route: "/", icon: "M3 10 12 3l9 7v10H15v-7H9v7H3z" },
  {
    label: "Курсы",
    route: "/courses",
    icon: "m2 9 10-5 10 5-10 5z M6 12v5q6 5 12 0v-5",
  },
  {
    label: "Знания",
    route: "/courses/library#materials",
    icon: "M12 6Q7 3 3 5v14q4-2 9 1 5-3 9-1V5q-4-2-9 1v14",
  },
];

export function cabinetNavigation(current: string) {
  const tabs = sections
    .map(
      ({ label, route, icon }) =>
        `<a href="${route}" ${label === current ? 'aria-current="page"' : ""}><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icon}"/></svg>${label}</a>`,
    )
    .join("");
  return `<header class="cabinet-header"><a class="cabinet-brand" href="/" aria-label="На главную">sachkov<span>.dev</span></a><nav class="cabinet-tabs" aria-label="Разделы кабинета">${tabs}</nav><a class="avatar" href="/account" aria-label="Личный кабинет"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="8" r="3.5"/><path d="M4 21q1-12 8-8 7-4 8 8"/></svg></a></header>`;
}

export function homePage(ownerLink: string, learning = "") {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Главная · Учебный кабинет</title>${cabinetHead}<body class="cabinet-home">${cabinetNavigation("Главная")}<main><h1>Главная</h1>${learning}<section class="panel"><h2>Моё обучение</h2><nav><a href="/courses/library#courses">Мои курсы</a><a href="/courses/library#materials">Мои материалы</a></nav></section>${ownerLink}</main></body></html>`;
}
