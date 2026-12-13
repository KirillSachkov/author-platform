export const profileMenu = "/author/profiles";
export const profiles = {
  guest: "Гость",
  recipient: "Получатель материала",
  buyer: "Покупатель курса",
  member: "Участник клуба",
};
export type Profile = keyof typeof profiles;
export function isProfile(key: string): key is Profile {
  return Object.hasOwn(profiles, key);
}

export const simulationApi = "/api/v1/author/simulation/";
export const trialForm = profileMenu + "/trial/";
export const trialProfiles = {
  ...profiles,
  subscriber: "Подписчик · полгода",
  registered: "Без покупок",
  lifetime: "Бессрочный участник",
  former: "Бывший участник",
  multiple: "Курс и клуб",
  declined: "Отказ оплаты",
};
export type TrialProfile = keyof typeof trialProfiles;
export function isTrialProfile(key: string): key is TrialProfile {
  return Object.hasOwn(trialProfiles, key);
}
export const trialActions = {
  open: "Открыть",
  month: "Через месяц",
  boundary: "К концу членства",
  year: "Через год",
  renew: "Продлить по графику",
  cancel: "Отключить продление",
  discount: "Завершить скидку",
  pay: "Оплатить год",
  decline: "Отказ банка",
  pending: "Задержать ответ",
  confirm: "Подтвердить оплату",
  refund: "Вернуть платёж",
  reset: "Сбросить профиль",
  finish: "Завершить и очистить",
};
export type TrialAction = keyof typeof trialActions;
export function isTrialAction(key: string): key is TrialAction {
  return Object.hasOwn(trialActions, key);
}
