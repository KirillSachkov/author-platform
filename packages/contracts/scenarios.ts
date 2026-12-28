export const runHost = /^run-([a-f0-9]{32})\.localhost(?::\d+)?$/;
const localHost =
  /^(?:127\.0\.0\.1|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)?localhost)(?::(\d{1,5}))?$/;
export function validScenarioHost(host: string) {
  const match = localHost.exec(host);
  if (!match) return false;
  const port = Number(match[1] ?? 80);
  return port > 0 && port <= 65535;
}
export function validScenarioOrigin(
  host: string,
  origin: string | undefined,
  delegated: boolean,
) {
  return origin === "http://" + host || (delegated && origin === undefined);
}
export const scenarioApi = "/api/v1/author/scenarios";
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
      "Сверь приглашение без вложений. Перейди в кабинет и выбери «Войти через Telegram».",
  },
};
export type Situation = keyof typeof situations;
export function isSituation(value: string): value is Situation {
  return Object.hasOwn(situations, value);
}
