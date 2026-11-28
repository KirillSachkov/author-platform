import assert from "node:assert/strict";
import test from "node:test";
import { materialCommand } from "../packages/contracts/materials.js";

await test("author clients can start one identified file on a specific video block", () => {
  const command = {
    action: "video_start",
    materialId: crypto.randomUUID(),
    blockId: crypto.randomUUID(),
    filename: "synthetic.mp4",
    bytes: 431,
    fingerprint: "a".repeat(64),
  };
  assert.equal(materialCommand.safeParse(command).success, true);
  assert.equal(
    materialCommand.safeParse({ ...command, blockId: undefined }).success,
    false,
  );
});

import { transfer } from "../apps/web/video-transfer.js";
await test("resuming Tus reads the confirmed offset and sends only the remaining bytes", async () => {
  const sent: number[] = [];
  await transfer(
    new Blob(["0123456789"]),
    "https://uploader.kinescope.io/v2/upload/synthetic",
    new AbortController().signal,
    () => {},
    async (_url, init) => {
      if (init?.method === "HEAD")
        return new Response(null, { headers: { "Upload-Offset": "6" } });
      assert.equal(new Headers(init?.headers).get("Upload-Offset"), "6");
      assert.ok(init?.body instanceof Blob);
      assert.equal(await init.body.text(), "6789");
      sent.push(init.body.size);
      return new Response(null, {
        status: 204,
        headers: { "Upload-Offset": "10" },
      });
    },
  );
  assert.deepEqual(sent, [4]);
});

await test("replacement identifies the previous attempt and retains the block", () => {
  const command = {
    action: "video_replace",
    materialId: crypto.randomUUID(),
    blockId: crypto.randomUUID(),
    previous: crypto.randomUUID(),
    filename: "replacement.mp4",
    bytes: 24,
    fingerprint: "b".repeat(64),
  };
  assert.equal(materialCommand.safeParse(command).success, true);
  assert.equal(
    materialCommand.safeParse({ ...command, previous: null }).success,
    false,
  );
});

import { parseVideoResponse } from "../packages/contracts/video-result.js";
await test("video operations accept only the expected attempt and provider destinations", () => {
  const id = crypto.randomUUID();
  const attempt = {
    id,
    label: "ap-upload-" + id,
    externalId: crypto.randomUUID(),
    state: "uploading",
    transferIssue: null,
    embed: null,
    endpoint: "https://eu-uploader-1.kinescope.io/v2/upload/synthetic",
    filename: "synthetic.mp4",
    bytes: 431,
  };
  assert.deepEqual(parseVideoResponse(200, { attempt }), { attempt });
  for (const change of [
    { state: "typo" },
    { state: "ready" },
    { transferIssue: "expired" },
    { endpoint: "https://example.org/upload" },
    { endpoint: "http://uploader.kinescope.io/upload" },
    { endpoint: "https://user@uploader.kinescope.io/upload" },
    { embed: "https://example.org/embed" },
    { bytes: "431" },
    { privateToken: "unexpected" },
  ]) {
    assert.throws(() =>
      parseVideoResponse(200, { attempt: { ...attempt, ...change } }),
    );
  }
  assert.throws(() =>
    parseVideoResponse(200, { attempt, warning: "recording_mismatch" }),
  );
  assert.throws(() =>
    parseVideoResponse(409, { error: "different_file", attempt }),
  );
  assert.deepEqual(parseVideoResponse(409, { error: "different_file" }), {
    error: "different_file",
  });
});

import { parseCommandReply } from "../packages/contracts/command-reply.js";
await test("delegated reads validate the reply for the requested video operation", () => {
  const command = {
    action: "video_status" as const,
    materialId: crypto.randomUUID(),
    blockId: crypto.randomUUID(),
  };
  assert.deepEqual(
    parseCommandReply("material", command, {
      status: 200,
      view: { attempt: null },
    }),
    { status: 200, view: { attempt: null } },
  );
  for (const reply of [
    { status: 200, view: { ok: true } },
    { status: 200, view: { attempt: null, secret: "unexpected" } },
    { status: 200, view: { attempt: null }, token: "unexpected" },
    { status: 401, view: { attempt: null } },
  ]) {
    assert.throws(() => parseCommandReply("material", command, reply));
  }
});

await test("a concurrent change of the video block type reaches both web and MCP as a conflict", () => {
  const command = {
    action: "video_start" as const,
    materialId: crypto.randomUUID(),
    blockId: crypto.randomUUID(),
    filename: "synthetic.mp4",
    bytes: 1,
    fingerprint: "a".repeat(64),
  };
  const view = { error: "video_block_missing" };
  assert.deepEqual(parseVideoResponse(409, view, command.action), view);
  assert.deepEqual(
    parseCommandReply("material", command, { status: 409, view }),
    { status: 409, view },
  );
  assert.deepEqual(parseVideoResponse(404, view, command.action), view);
});
