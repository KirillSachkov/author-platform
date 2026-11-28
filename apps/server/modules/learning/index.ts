import * as database from "./adapters/database.js";

export function activity(account: string) {
  return database.activity(account);
}
export function completed(account: string, material: string) {
  return database.completed(account, material);
}
export function mark(account: string, material: string, value: boolean) {
  return database.mark(account, material, value);
}
export function position(account: string, recording: string) {
  return database.position(account, recording);
}
export function savePosition(
  account: string,
  material: string,
  block: string,
  recording: string,
  seconds: number,
) {
  return database.savePosition(account, material, block, recording, seconds);
}
