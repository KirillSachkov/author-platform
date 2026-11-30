export function homePage(ownerLink: string) {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Главная · Учебный кабинет</title><link rel="stylesheet" href="/cabinet.css"><main><nav aria-label="Кабинет"><a href="/account">Личный кабинет</a> ${ownerLink}</nav><h1>Главная</h1><section class="panel"><h2>Моё обучение</h2><nav><a href="/courses/library#courses">Мои курсы</a><a href="/courses/library#materials">Мои материалы</a></nav></section></main></html>`;
}
