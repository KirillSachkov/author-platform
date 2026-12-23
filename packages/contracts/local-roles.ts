import { z } from "zod";

export const localRolePath = "/api/v1/auth/local-role";
// Situations a buyer can be in. Each one is a synthetic account of the stand database.
export const localStates = [
  "new",
  "telegram",
  "course",
  "club",
  "renewing",
  "ending",
  "ended",
  "declined",
] as const;
export type LocalState = (typeof localStates)[number];
export const localRole = z.strictObject({
  role: z.enum(["guest", "buyer", "author", ...localStates]),
});
export type LocalRole = z.infer<typeof localRole>["role"];

export const localLearner = "learner@example.test";
const mailbox = "@state.example.test";
// A copy replaces an account that was changed by hand while checking a page.
export const localStateEmail = (state: LocalState, copy: number) =>
  state + (copy > 1 ? "-" + copy : "") + mailbox;
export function localStateOf(email: string) {
  if (!email.endsWith(mailbox)) return undefined;
  const name = email.slice(0, -mailbox.length).replace(/-\d+$/, "");
  return localStates.find((state) => state === name);
}

export function localRolesEnabled() {
  return Boolean(
    process.env.STAND_ROLE_KEY &&
    process.env.PLATFORM_VERIFICATION === "local" &&
    process.env.STAND_TLS !== "1" &&
    !process.env.SCENARIO_CHILD,
  );
}
