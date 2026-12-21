import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("imported media requires current lesson access and an unchanged block on every request", async (t) => {
  const id = "00000000-0000-4000-8000-000000000046";
  const block = "00000000-0000-4000-8000-000000000047";
  const dir = await mkdtemp(join(tmpdir(), "recording-"));
  t.after(() => rm(dir, { recursive: true }));
  await writeFile(join(dir, block + ".mp4"), "0123456789");
  await writeFile(join(dir, block + ".jpg"), "poster");
  let allowed = true;
  let visits = 0;
  let text = "Запись";
  const environment = {
    STAND_SERVER_PREVIEW: "1",
    STAND_RECORDING_DIR: dir,
    STAND_RECORDING_LINKS: JSON.stringify({
      [block]: {
        material: id,
        url: "https://example.org/lesson",
        digest: createHash("sha256").update(text).digest("hex"),
        chapters: [
          { start: 75, title: "Настройки" },
          { start: 0, title: "Начало" },
        ],
      },
    }),
  };
  const web = await startWebFixture((req, res) => {
    if (!allowed || req.headers.cookie !== "session=yes")
      return json(res, 403, {});
    const path = "/api/v1/lessons/" + id;
    if (req.url === path + "/recordings/" + block)
      return json(res, 200, { text });
    if (req.url !== path) return json(res, 404, {});
    visits++;
    return json(res, 200, {
      material: {
        id,
        title: "Свет",
        blocks: [
          {
            id: block,
            version: 1,
            body: { kind: "text", style: "markdown", text },
            alternatives: [],
          },
        ],
      },
      author: false,
      completed: null,
    });
  }, environment);
  t.after(web.close);
  Object.assign(process.env, environment);
  const { deliveryPage } = await import("../apps/web/delivery-page.js");
  const delivered = deliveryPage({
    id,
    title: "Свет",
    blocks: [
      {
        id: block,
        version: 1,
        body: { kind: "text", style: "markdown", text },
        alternatives: [],
      },
    ],
  });
  assert.match(delivered, /href="https:\/\/example.org\/lesson"/);
  assert.doesNotMatch(delivered, /<video/);
  const headers = { Cookie: "session=yes" };
  const url = web.url + "/recordings/" + block + ".mp4";
  const page = await fetch(web.url + "/lessons/" + id, { headers });
  const html = await page.text();
  assert.match(html, /data-seek="0".*data-seek="75"/);
  assert.match(html, /<video [^>]*controls[^>]*src="\/recordings\//);
  assert.equal((await fetch(url)).status, 404);
  const part = await fetch(url, {
    headers: { ...headers, Range: "bytes=2-5" },
  });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 2-5/10");
  assert.equal(await part.text(), "2345");
  assert.equal(
    (await fetch(url, { headers: { ...headers, Range: "bytes=10-" } })).status,
    416,
  );
  const poster = url.replace(".mp4", ".jpg");
  assert.equal(await (await fetch(poster, { headers })).text(), "poster");
  await writeFile(join(dir, block + ".jpg"), "");
  assert.equal((await fetch(poster, { headers, method: "HEAD" })).status, 404);
  assert.equal((await fetch(poster, { headers })).status, 404);
  await writeFile(join(dir, block + ".jpg"), "poster");
  assert.equal(visits, 1);
  allowed = false;
  assert.equal((await fetch(url, { headers })).status, 404);
  assert.equal((await fetch(poster, { headers })).status, 404);
  allowed = true;
  text = "Новый блок";
  assert.equal((await fetch(url, { headers })).status, 404);
  assert.equal((await fetch(poster, { headers })).status, 404);
});
