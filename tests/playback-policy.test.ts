import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import {
  playbackAvailable,
  sessionTickets,
} from "../apps/server/modules/materials/protection.js";

await test("attested DRM enables public playback only", () => {
  const project = randomUUID();
  const external = randomUUID();
  const callback = "https://example.test/authorize";
  const credentials = "synthetic:callback";
  const secret = "synthetic-secret";
  Object.assign(process.env, {
    KINESCOPE_PROJECT_ID: project,
    KINESCOPE_STRICT_PROJECT: project,
    KINESCOPE_CALLBACK_URL: callback,
    KINESCOPE_CALLBACK_CREDENTIALS: credentials,
    KINESCOPE_PLAYBACK_SECRET: secret,
    KINESCOPE_DRM_ATTESTATION: JSON.stringify({
      project,
      videos: [external],
      callback,
      verifiedAt: new Date(Date.now() - 1000).toISOString(),
      validUntil: new Date(Date.now() + 60000).toISOString(),
      evidence: "a".repeat(64),
      configuration: createHash("sha256")
        .update(JSON.stringify([project, callback, credentials, secret]))
        .digest("hex"),
    }),
  });
  const recording = { project, external, encrypted: true };
  assert.equal(playbackAvailable(recording, true), true);
  assert.equal(playbackAvailable(recording, false), false);
  try {
    for (const value of [" ", external + ",invalid", external + ","]) {
      process.env.KINESCOPE_SESSION_TICKET_VIDEOS = value;
      assert.equal(sessionTickets(), false);
      assert.equal(playbackAvailable(recording, false), false);
    }
    process.env.KINESCOPE_SESSION_TICKET_VIDEOS = external;
    assert.equal(playbackAvailable(recording, false), true);
  } finally {
    delete process.env.KINESCOPE_SESSION_TICKET_VIDEOS;
  }
});

await test("upgrading rejects previously signed closed permits without querying viewer data", async () => {
  const { createHmac } = await import("node:crypto");
  const { authorizePlayback } =
    await import("../apps/server/modules/materials/playback.js");
  const external = randomUUID();
  const payload = Buffer.from(
    JSON.stringify({
      account: "synthetic-buyer",
      session: "synthetic-session",
      preview: false,
      course: randomUUID(),
      material: randomUUID(),
      block: randomUUID(),
      generation: 1,
      recording: randomUUID(),
      external,
      delegation: null,
      exp: Math.floor(Date.now() / 1000) + 200,
    }),
  ).toString("base64url");
  const secret = "synthetic-upgrade-secret";
  const credentials = "synthetic:callback";
  process.env.KINESCOPE_PLAYBACK_SECRET = secret;
  process.env.KINESCOPE_CALLBACK_CREDENTIALS = credentials;
  const signature = createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  const request = new Request("https://example.test/authorize", {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(credentials).toString("base64"),
    },
    body: JSON.stringify({
      type: "vod",
      id: external,
      token: payload + "." + signature,
    }),
  });
  assert.equal((await authorizePlayback(request)).status, 403);
});
