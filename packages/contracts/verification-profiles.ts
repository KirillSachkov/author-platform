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
