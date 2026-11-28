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
