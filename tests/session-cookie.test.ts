import assert from "node:assert/strict";
import { test } from "node:test";

await test("behind an HTTPS address the session cookie travels only over HTTPS and keeps its name", async () => {
  process.env.BETTER_AUTH_SECRET = "s".repeat(32);
  process.env.RECOVERY_PUBLIC_ORIGIN = "https://studio.example.test";
  delete process.env.BETTER_AUTH_URL;
  delete process.env.STAND_ROLE_KEY;
  const { auth } =
    await import("../apps/server/modules/identity/adapters/better-auth.js");
  const { sessionToken } = (await auth().$context).authCookies;
  assert.equal(sessionToken.name, "better-auth.session_token");
  assert.equal(sessionToken.attributes.secure, true);
  assert.equal(sessionToken.attributes.httpOnly, true);
});
