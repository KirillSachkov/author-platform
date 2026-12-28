// Run in a fresh API-container process for each step. Only provider I/O is controlled.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const input = JSON.parse(readFileSync(0, "utf8"));
process.env.KINESCOPE_DELETE_TOKEN = "synthetic-delete";
process.env.KINESCOPE_PROJECT_ID = input.project;
process.env.KINESCOPE_API_TOKEN = "synthetic-provider-token";
process.env.KINESCOPE_WEBHOOK_CREDENTIALS = "synthetic:fixture";
const { handleMaterials, videoWebhook } =
  await import("../apps/server/modules/materials/index.js");
const webhook = (valid) =>
  videoWebhook(
    new Request("http://localhost/integrations/kinescope/v1/webhook", {
      method: "POST",
      headers: {
        authorization: valid
          ? "Basic " + Buffer.from("synthetic:fixture").toString("base64")
          : "",
      },
      body: JSON.stringify({
        event: "media.update.status",
        data: { id: input.external, status: "done" },
      }),
    }),
  );
async function material(command) {
  return handleMaterials(
    new Request("http://localhost/api/v1/materials", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: input.cookie },
      body: JSON.stringify(command),
    }),
  );
}
let privacy = input.privacy;
const privacyWrites = [];
let starts = 0,
  reads = 0;
globalThis.fetch = async (url, options) => {
  if (input.latency)
    await delay(input.latency, undefined, { signal: options.signal });
  if (options.method === "HEAD") {
    assert.equal(new URL(url).hostname, "eu-uploader-1.kinescope.io");
    assert.equal(new Headers(options.headers).get("authorization"), null);
    return new Response(null, {
      status: input.mode === "expired" ? 410 : 200,
      headers: { "Upload-Offset": "0" },
    });
  }
  if (options.method === "DELETE") {
    assert.equal(
      new Headers(options.headers).get("authorization"),
      "Bearer synthetic-delete",
    );
    assert.equal(new URL(url).pathname, "/v1/videos/" + input.external);
    if (input.mode === "delete_unavailable")
      return new Response(null, { status: 503 });
    return Response.json({ data: { success: true } });
  }
  assert.equal(
    options.headers.Authorization,
    "Bearer synthetic-provider-token",
  );
  const target = new URL(url);
  if (
    target.pathname.startsWith("/v1/projects/") &&
    input.mode === "project_failure"
  )
    return new Response(null, { status: 503 });
  if (target.hostname === "uploader.kinescope.io") {
    assert.equal(target.pathname, "/v2/init");
    if (input.mode === "detach_during_init") {
      const recording = JSON.parse(options.body).title.slice(
        "ap-upload-".length,
      );
      const { materialId, blockId } = input.command;
      assert.equal(
        (
          await material({
            action: "video_detach",
            materialId,
            blockId,
            previous: recording,
            version: 1,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await material({
            action: "video_delete",
            materialId,
            recordingId: recording,
          })
        ).status,
        409,
      );
    }
    starts++;
    if (input.mode === "unknown") throw new Error("synthetic lost reply");
    if (input.mode === "rejected") return new Response(null, { status: 403 });
    if (input.mode === "early") assert.equal((await webhook(true)).status, 200);
    return Response.json({
      data: {
        id: input.external,
        endpoint: "https://eu-uploader-1.kinescope.io/v2/upload/synthetic",
      },
    });
  }
  assert.equal(target.hostname, "api.kinescope.io");
  if (target.pathname === "/v1/projects/" + input.project)
    return Response.json({
      data: { id: input.project, encrypted: input.encrypted === true },
    });
  reads++;
  if (target.pathname === "/v1/videos") {
    const match = {
      id: input.external,
      title: target.searchParams.get("q"),
      project_id: input.project,
    };
    return Response.json({
      data: input.mode === "detach_during_init" ? [] : [match],
      meta: { pagination: { total: input.mode === "ambiguous" ? 2 : 1 } },
    });
  }
  assert.equal(target.pathname, "/v1/videos/" + input.external);
  if (options.method === "PATCH") {
    assert.equal(target.pathname, "/v1/videos/" + input.external);
    assert.ok(privacy);
    const change = JSON.parse(options.body);
    assert.deepEqual(Object.keys(change).sort(), [
      "privacy_domains",
      "privacy_type",
    ]);
    privacyWrites.push(change);
    privacy = change;
    if (input.mode === "privacy_lost_response")
      throw new Error("response_lost");
    return Response.json({ data: {} });
  }
  if (input.mode === "missing") return new Response(null, { status: 404 });
  let state = input.state;
  if (input.mode === "race" && reads === 1) {
    const poll = await handleMaterials(
      new Request("http://localhost/api/v1/materials", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: input.cookie },
        body: JSON.stringify(input.command),
      }),
    );
    assert.equal((await poll.json()).attempt.state, "processing");
  } else if (input.mode === "race" && reads === 2) {
    state = "processing";
  }
  return Response.json({
    data: {
      id: input.external,
      project_id:
        input.mode === "mismatch" ? crypto.randomUUID() : input.project,
      status: state,
      ...privacy,

      title: input.title ?? "synthetic",
      embed_link: input.embed ?? "https://kinescope.io/embed/synthetic",
    },
  });
};
async function respond() {
  if (input.command?.action === "verify_published") {
    const { verifyPublishedVideos } =
      await import("../apps/server/modules/materials/index.js");
    return Response.json(await verifyPublishedVideos());
  }
  if (input.webhook !== undefined) return webhook(input.webhook);
  if (["publishLessons", "syncVideoPrivacy"].includes(input.command.action)) {
    if (input.mode === "no_attestation")
      delete process.env.KINESCOPE_DRM_ATTESTATION;
    if (input.mode === "expired_attestation") {
      const proof = JSON.parse(process.env.KINESCOPE_DRM_ATTESTATION);
      proof.validUntil = "2000-01-01T00:00:00.000Z";
      process.env.KINESCOPE_DRM_ATTESTATION = JSON.stringify(proof);
    }
    if (input.mode === "missing_signing")
      delete process.env.KINESCOPE_PLAYBACK_SECRET;
    if (input.mode === "wrong_strict")
      delete process.env.KINESCOPE_STRICT_PROJECT;
    const { handleCourses } =
      await import("../apps/server/modules/catalogue/index.js");
    return handleCourses(
      new Request("http://localhost/api/v1/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: input.cookie },
        body: JSON.stringify(input.command),
      }),
    );
  }
  return material(input.command);
}
const reply = await respond();
console.log(
  JSON.stringify({
    code: reply.status,
    body: await reply.text(),
    starts,
    reads,
    privacy,
    privacyWrites,
  }),
);
