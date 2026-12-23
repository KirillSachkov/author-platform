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

await test("standard Kinescope DRM accepts new encrypted recordings in one configured project", () => {
  const project = randomUUID();
  const recording = { project, external: randomUUID(), encrypted: true };
  const config = {
    KINESCOPE_PROJECT_ID: project,
    KINESCOPE_STRICT_PROJECT: project,
    KINESCOPE_DRM_MODE: "standard",
    KINESCOPE_CALLBACK_URL:
      "https://example.test/integrations/kinescope/v1/authorize",
    KINESCOPE_CALLBACK_CREDENTIALS: "provider:synthetic",
    KINESCOPE_PLAYBACK_SECRET: "s".repeat(32),
  };
  const saved = { ...process.env };
  try {
    delete process.env.KINESCOPE_DRM_ATTESTATION;
    Object.assign(process.env, config);
    assert.equal(sessionTickets(), true);
    for (const open of [false, true]) {
      assert.equal(playbackAvailable(recording, open), true);
      assert.equal(
        playbackAvailable({ ...recording, external: randomUUID() }, open),
        true,
      );
      assert.equal(
        playbackAvailable({ ...recording, encrypted: false }, open),
        false,
      );
      assert.equal(
        playbackAvailable({ ...recording, project: randomUUID() }, open),
        false,
      );
      assert.equal(
        playbackAvailable({ ...recording, external: null }, open),
        false,
      );
    }
    for (const [key, value] of Object.entries({
      ...config,
      KINESCOPE_PROJECT_ID: randomUUID(),
      KINESCOPE_STRICT_PROJECT: randomUUID(),
      KINESCOPE_DRM_MODE: "invalid",
      KINESCOPE_CALLBACK_URL:
        "http://example.test/integrations/kinescope/v1/authorize",
      KINESCOPE_CALLBACK_CREDENTIALS: "no-password",
      KINESCOPE_PLAYBACK_SECRET: "",
    })) {
      Object.assign(process.env, config, { [key]: value });
      assert.equal(sessionTickets(), false, key);
      assert.equal(playbackAvailable(recording, false), false, key);
    }
  } finally {
    process.env = saved;
  }
});
