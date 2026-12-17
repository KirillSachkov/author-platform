import { z } from "zod";

export const transferStart = "transfer";
export function transferEntry(username: string) {
  const name = z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]{1,28}bot$/i)
    .parse(username);
  return "https://t.me/" + name + "?start=" + transferStart;
}
