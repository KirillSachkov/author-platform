export const scenarioMenu = "/author/verification";
export const scenarioControl = scenarioMenu + "/runs";
export const scenarioEmail = "reader@example.test";

export const situations = {
  visit: {
    title: "Первый визит",
    role: "Гость",
    initial: "Открыто предложение курса. Учётной записи ещё нет.",
    steps: "Перейди в кабинет, запроси письмо и введи код.",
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
    steps: "Перейди по ссылке из ответа бота и зарегистрируйся по почте.",
  },
};
export type Situation = keyof typeof situations;
export function isSituation(value: string): value is Situation {
  return Object.hasOwn(situations, value);
}
