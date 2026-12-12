export const runHost = /^run-([a-f0-9]{32})\.localhost(?::\d+)?$/;
export const ownerHost =
  /^(?:127\.0\.0\.1|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)?localhost)(?::\d+)?$/;
export const scenarioMenu = "/author/verification";
export const scenarioControl = scenarioMenu + "/runs";
export const scenarioEmail = "reader@example.test";

export const situations = {
  visit: {
    title: "Первый визит",
    role: "Гость",
    initial: "Открыто предложение курса. Учётной записи ещё нет.",
    steps:
      "Перейди в кабинет, запроси код для reader@example.test и открой тестовую почту.",
  },
  migration: {
    title: "Репетиция переноса курса",
    role: "Действующий ученик",
    initial:
      "Кабинет, закрытый урок и группа сопоставлены в отдельной синтетической базе.",
    steps:
      "Открой прежнюю ссылку на урок, сверь отметку и проверь кабинет. Подтверждение нового бота разыграно локально.",
  },
  "migration-boundary": {
    title: "Окончание включённого года клуба",
    role: "Перенесённый ученик",
    initial:
      "Клубный год заканчивается во время репетиции. Бот проверяет права в двух синтетических чатах.",
    steps:
      "Открой кабинет и сверь сроки курса, клуба, общей группы и закрытого канала.",
  },
  "migration-lifetime": {
    title: "Бессрочное членство после переноса",
    role: "Владелец переносимого курса",
    initial:
      "В отдельной базе проверяются две партии, откат и доступ после первой годовщины. Для прохождения всех шагов выбери сегодняшнюю или прошедшую дату.",
    steps:
      "Открой урок по прежней ссылке. В кабинете сверь клуб, группу и канал. На странице незаконченного прогона проверь исключения.",
  },
  learner: {
    title: "Возвращение ученика",
    role: "Ученик",
    initial: "Курс куплен, первый урок начат.",
    steps: "Открой покупку в кабинете и продолжи урок.",
  },
  author: {
    title: "Работа автора",
    role: "Тестовый автор",
    initial: "В программе есть опубликованный урок и черновик.",
    steps: "Измени программу и опубликуй материал.",
  },
  telegram: {
    title: "Приглашение в Telegram",
    role: "Гость",
    initial: "Бот ответил на синтетическое сообщение /start.",
    steps:
      "Перейди по ссылке из ответа бота и зарегистрируйся с адресом reader@example.test.",
  },
};
export type Situation = keyof typeof situations;
export function isSituation(value: string): value is Situation {
  return Object.hasOwn(situations, value);
}
