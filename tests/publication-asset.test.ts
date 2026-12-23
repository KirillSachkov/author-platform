import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import type { Draft } from "../packages/contracts/materials.js";

// The module takes its storage folder once, when it is loaded.
const root = await mkdtemp(join(tmpdir(), "material-assets-"));
process.env.MATERIAL_OBJECT_ROOT = root;
process.once("exit", () => rmSync(root, { recursive: true, force: true }));
const { publicationAsset } =
  await import("../apps/server/modules/materials/index.js");

await test("a published image also referenced as a file displays inline in either order", async () => {
  const material = crypto.randomUUID(),
    asset = crypto.randomUUID();
  await mkdir(join(root, material));
  await writeFile(
    join(root, material, asset),
    Buffer.from("89504e470d0a1a0a", "hex"),
  );
  const blocks: Draft["blocks"] = (["file", "image"] as const).map((kind) => ({
    id: crypto.randomUUID(),
    version: 1,
    alternatives: [],
    body: { kind, text: "Картинка", assetId: asset },
  }));
  for (const order of [blocks, blocks.toReversed()]) {
    const reply = await publicationAsset(
      { id: material, title: "Урок", blocks: order },
      asset,
    );
    assert.equal(reply.headers.get("content-disposition"), "inline");
    assert.equal(reply.headers.get("content-type"), "image/png");
  }
  const portrait = crypto.randomUUID();
  await writeFile(
    join(root, material, portrait),
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="20" height="40"/></svg>',
  );
  const picture = {
    ...blocks[1]!,
    body: {
      kind: "image" as const,
      text: "Схема",
      assetId: asset,
      portraitAssetId: portrait,
    },
  };
  const graphic = await publicationAsset(
    { id: material, title: "Урок", blocks: [picture] },
    portrait,
  );
  assert.equal(graphic.headers.get("content-type"), "image/svg+xml");
  assert.equal(graphic.headers.get("content-disposition"), "attachment");
  assert.match(
    graphic.headers.get("content-security-policy") ?? "",
    /sandbox; default-src 'none'/,
  );
  const alternative = await publicationAsset(
    {
      id: material,
      title: "Урок",
      blocks: [
        {
          id: crypto.randomUUID(),
          version: 2,
          body: { kind: "text", text: "Урок", style: "paragraph" },
          alternatives: [{ kind: "image", assetId: asset, text: "Картинка" }],
        },
      ],
    },
    asset,
  );
  assert.equal(alternative.status, 404);
});

await test("the browser keeps a lesson image and confirms it, but never keeps an attachment", async () => {
  const material = crypto.randomUUID(),
    asset = crypto.randomUUID();
  await mkdir(join(root, material));
  await writeFile(
    join(root, material, asset),
    Buffer.from("89504e470d0a1a0a", "hex"),
  );
  const blocks: Draft["blocks"] = (["file", "image"] as const).map((kind) => ({
    id: crypto.randomUUID(),
    version: 1,
    alternatives: [],
    body: { kind, text: "Картинка", assetId: asset },
  }));
  const read = (known: string | null) =>
    publicationAsset({ id: material, title: "Урок", blocks }, asset, known);
  const first = await read(null);
  assert.equal(first.headers.get("cache-control"), "private, no-cache");
  assert.equal(first.headers.get("content-length"), "8");
  assert.equal((await first.arrayBuffer()).byteLength, 8);
  const again = await read(first.headers.get("etag"));
  assert.equal(again.status, 304);
  assert.equal(again.body, null);
  const file = await publicationAsset(
    { id: material, title: "Урок", blocks: [blocks[0]!] },
    asset,
    `"${asset}"`,
  );
  assert.equal(file.status, 200, "an attachment is never kept by the browser");
  assert.equal(file.headers.get("cache-control"), "private, no-store");
  await file.body?.cancel();
});
