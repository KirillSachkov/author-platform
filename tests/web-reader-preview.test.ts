import assert from "node:assert/strict";
import { chapterArt } from "../apps/web/chapter-art.js";
import { test } from "node:test";
import { json, startWebFixture } from "./web-auth.fixture.js";

await test("reader layout is independent of local roles", async (t) => {
  const web = await startWebFixture(
    (_req, res) =>
      json(res, 200, {
        material: {
          id: "00000000-0000-4000-8000-000000000046",
          title: "Свет",
          blocks: [],
        },
        author: false,
        completed: null,
      }),
    { STAND_ROLE_KEY: "" },
  );
  t.after(web.close);
  const page = await fetch(
    web.url +
      "/courses/00000000-0000-4000-8000-000000000045/lessons/00000000-0000-4000-8000-000000000046",
  );
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('src="/navigation-prototype.js?v='));
  assert.doesNotMatch(html, /data-local-role|class="navlab"/);
  const css = await (await fetch(web.url + "/cabinet.css")).text();
  assert.ok(css.includes(".object-heading"));
  // Every drawing of a chapter has its own background.
  for (let n = 1; n <= 9; n++) {
    const tone = /ncc-art ncc-(\w+)/.exec(chapterArt(n, false))![1]!;
    assert.ok(tone === "sand" || css.includes(`.ncc-${tone}{`), tone);
  }
});

await test("unchanged shared assets revalidate without retransmitting their bodies", async (t) => {
  const web = await startWebFixture((_req, res) => json(res, 404, {}));
  t.after(web.close);
  for (const path of [
    "/cabinet.css",
    "/author.css",
    "/cabinet.js",
    "/fonts/manrope.woff2",
  ]) {
    const first = await fetch(web.url + path);
    const tag = first.headers.get("etag");
    assert.ok(tag);
    await first.arrayBuffer();
    const next = await fetch(web.url + path, {
      headers: { "If-None-Match": tag },
    });
    assert.equal(next.status, 304);
    assert.equal(await next.text(), "");
  }
});

await test("recording configuration rejects malformed SHA-256 digests", async (t) => {
  const block = "00000000-0000-4000-8000-000000000046";
  const previous = process.env.STAND_RECORDING_LINKS;
  t.after(() => {
    if (previous === undefined) delete process.env.STAND_RECORDING_LINKS;
    else process.env.STAND_RECORDING_LINKS = previous;
  });
  process.env.STAND_RECORDING_LINKS = JSON.stringify({
    [block]: {
      material: block,
      digest: "x".repeat(64),
      url: "https://example.org/lesson",
      chapters: [],
    },
  });
  await assert.rejects(import("../apps/web/linked-recording.js"), /digest/);
});
