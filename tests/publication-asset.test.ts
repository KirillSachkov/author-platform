import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import sharp from "sharp";
import type { Draft, ImageWidth } from "../packages/contracts/materials.js";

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

await test("a phone gets a small copy of a large picture, and the original when that serves better", async () => {
  const material = crypto.randomUUID();
  await mkdir(join(root, material));
  const store = async (data: Buffer | string) => {
    const id = crypto.randomUUID();
    await writeFile(join(root, material, id), data);
    return id;
  };
  const read = (
    asset: string,
    width?: ImageWidth,
    known: string | null = null,
  ) =>
    publicationAsset(
      {
        id: material,
        title: "Урок",
        blocks: [
          {
            id: crypto.randomUUID(),
            version: 1,
            alternatives: [],
            body: { kind: "image", text: "Обложка", assetId: asset },
          },
        ],
      },
      asset,
      known,
      width,
    );
  const noise = (width: number, height: number) =>
    sharp({
      create: {
        width,
        height,
        channels: 3,
        background: "#888",
        noise: { type: "gaussian", mean: 128, sigma: 30 },
      },
    });
  // A camera stores this one on its side: 1000 across and 600 down on the screen.
  const large = await store(
    await noise(600, 1000).withMetadata({ orientation: 6 }).png().toBuffer(),
  );
  const [small, twin] = await Promise.all([read(large, 480), read(large, 480)]);
  assert.equal(small.headers.get("content-type"), "image/webp");
  assert.equal(small.headers.get("content-disposition"), "inline");
  assert.equal(small.headers.get("cache-control"), "private, no-cache");
  const bytes = Buffer.from(await small.arrayBuffer());
  assert.equal(small.headers.get("content-length"), String(bytes.length));
  assert.deepEqual(Buffer.from(await twin.arrayBuffer()), bytes);
  const shown = await sharp(bytes).metadata();
  assert.deepEqual([shown.width, shown.height], [480, 288]);
  const tag = small.headers.get("etag");
  assert.equal((await read(large, 480, tag)).status, 304);
  const other = await read(large, 1600, tag);
  assert.equal(other.status, 200, "another width is another picture");
  const same = await sharp(Buffer.from(await other.arrayBuffer())).metadata();
  assert.equal(same.width, 1000, "a picture is never enlarged");
  const whole = await read(large);
  assert.equal(whole.headers.get("content-type"), "image/png");
  assert.equal(whole.headers.get("etag"), `"${large}"`);
  await whole.body?.cancel();

  const light = await store(await noise(60, 40).png().toBuffer());
  const damaged = await store(
    Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      Buffer.alloc(50000),
    ]),
  );
  const drawing = await store(
    `<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(50000)}</svg>`,
  );
  const frames = await store(
    await sharp(
      await Promise.all([1, 2].map(() => noise(500, 300).png().toBuffer())),
      { join: { animated: true } },
    )
      .webp({ lossless: true })
      .toBuffer(),
  );
  // Half a megabyte that unpacks into more than the service can spare.
  const bomb = await store(
    await sharp({
      create: { width: 5000, height: 4000, channels: 3, background: "#c86" },
    })
      .jpeg({ progressive: true })
      .toBuffer(),
  );
  for (const [asset, type] of [
    [light, "image/png"],
    [bomb, "image/jpeg"],
    [damaged, "image/png"],
    [drawing, "image/svg+xml"],
    [frames, "image/webp"],
  ] as const) {
    const reply = await read(asset, 480);
    assert.equal(reply.headers.get("content-type"), type);
    assert.equal(reply.headers.get("etag"), `"${asset}"`);
    await reply.body?.cancel();
    assert.equal((await read(asset, 480, `"${asset}"`)).status, 304);
  }
});
