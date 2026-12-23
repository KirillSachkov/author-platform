import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { cabinetHead } from "../apps/web/cabinet-shell.js";
import { json, startWebFixture } from "./web-auth.fixture.js";

interface Reply {
  status: number | undefined;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}
// fetch would unpack the answer and hide its encoding.
const raw = (url: string, headers: Record<string, string> = {}) =>
  new Promise<Reply>((resolve, reject) => {
    request(url, { headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }),
      );
    })
      .on("error", reject)
      .end();
  });
const addresses = [...cabinetHead.matchAll(/(?:src|href)="([^"]+)"/g)].map(
  (match) => match[1]!,
);

await test("a file named by a page is kept for good, any other address is asked again", async (t) => {
  const web = await startWebFixture((_req, res) => json(res, 404, {}));
  t.after(web.close);
  assert.ok(addresses.length >= 4);
  for (const address of addresses) {
    const named = await raw(web.url + address);
    assert.equal(named.status, 200, address);
    assert.match(String(named.headers["cache-control"]), /immutable/);
    // A page of the previous release may still ask for its own version.
    for (const other of [address.split("?")[0]!, address + "x"]) {
      const reply = await raw(web.url + other);
      assert.equal(reply.status, 200, other);
      assert.equal(reply.headers["cache-control"], "no-cache");
    }
  }
});

await test("a style arrives packed in a way the browser accepts", async (t) => {
  const web = await startWebFixture((_req, res) => json(res, 404, {}));
  t.after(web.close);
  const get = (accept: string) =>
    raw(web.url + "/cabinet.css", accept ? { "Accept-Encoding": accept } : {});
  const plain = await get("");
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(plain.headers.vary, "Accept-Encoding");
  const brotli = await get("gzip, deflate, br");
  assert.equal(brotli.headers["content-encoding"], "br");
  assert.deepEqual(brotliDecompressSync(brotli.body), plain.body);
  const gzip = await get("gzip, br;q=0");
  assert.equal(gzip.headers["content-encoding"], "gzip");
  assert.deepEqual(gunzipSync(gzip.body), plain.body);
});

await test("every module a script imports is served", async (t) => {
  const web = await startWebFixture((_req, res) => json(res, 404, {}));
  t.after(web.close);
  const seen = new Set(["/learning.js", "/commerce.js", "/video-client.js"]);
  for (const route of seen) {
    const reply = await raw(web.url + route);
    assert.equal(reply.status, 200, route);
    for (const [, part] of reply.body
      .toString()
      .matchAll(/(?:from|import)\s*"\.(\/chunk-[^"]+)"/g))
      seen.add(part!);
  }
  assert.ok(seen.size > 3);
});
