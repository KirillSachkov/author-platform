import { z } from "zod";

export const localRolePath = "/api/v1/auth/local-role";
export const localRole = z.strictObject({
  role: z.enum(["guest", "buyer", "author"]),
});
export type LocalRole = z.infer<typeof localRole>["role"];

export function localRolesEnabled() {
  return Boolean(
    process.env.STAND_ROLE_KEY &&
    process.env.PLATFORM_VERIFICATION === "local" &&
    process.env.STAND_TLS !== "1" &&
    !process.env.SCENARIO_CHILD,
  );
}
