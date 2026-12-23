import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { sendAsset } from "../apps/web/lesson-asset.js";
import { unavailable } from "../apps/web/unavailable.js";

async function listen(t: TestContext, answer: RequestListener) {
  const server = createServer(answer).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function proxy(t: TestContext, api: RequestListener) {
  process.env.API_URL = await listen(t, api);
  return listen(t, (req, res) => {
    sendAsset(req, res, req.url ?? "/", new Headers()).catch(() =>
      unavailable(res, "Недоступно"),
    );
  });
}

await test("a kept lesson image is confirmed without sending it again", async (t) => {
  const web = await proxy(t, (req, res) => {
    const kept = req.headers["if-none-match"] === '"image"';
    res.writeHead(kept ? 304 : 200, {
      ETag: '"image"',
      "Cache-Control": "private, no-cache",
      "Content-Type": "image/png",
    });
    res.end(kept ? undefined : "pixels");
  });
  const first = await fetch(web + "/a");
  assert.equal(await first.text(), "pixels");
  assert.equal(first.headers.get("cache-control"), "private, no-cache");
  const again = await fetch(web + "/a", {
    headers: { "If-None-Match": first.headers.get("etag") ?? "" },
  });
  assert.equal(again.status, 304);
});

await test("a refused lesson image stays refused", async (t) => {
  const web = await proxy(t, (_req, res) =>
    res.writeHead(403, { "Cache-Control": "private, no-store" }).end("{}"),
  );
  const reply = await fetch(web + "/a", {
    headers: { "If-None-Match": '"image"' },
  });
  assert.equal(reply.status, 403);
  assert.equal(reply.headers.get("cache-control"), "private, no-store");
});

await test("an API lost in the middle of a file ends one answer, not the web process", async (t) => {
  let served = 0;
  const web = await proxy(t, (_req, res) => {
    if (served++) return void res.end("whole");
    res.writeHead(200, { "Content-Length": "1000" });
    res.write("part", () => res.destroy());
  });
  await assert.rejects(fetch(web + "/a").then((r) => r.arrayBuffer()));
  assert.equal(await (await fetch(web + "/a")).text(), "whole");
});

await test("a stopped process finishes the request it has taken", async () => {
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { createServer } from "node:http";
       import { drainOnStop } from ${JSON.stringify(new URL("../packages/runtime/shutdown.js", import.meta.url).href)};
       const server = createServer((_req, res) => {
         console.log("taken");
         setTimeout(() => res.end("answered".repeat(500_000)), 300);
       });
       drainOnStop(server);
       server.listen(0, "127.0.0.1", () => console.log(server.address().port));`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const line = async () =>
    String(((await once(child.stdout, "data")) as [Buffer])[0]).trim();
  const url = `http://127.0.0.1:${await line()}/`;
  const taken = line();
  const reply = fetch(url);
  await taken;
  const stopped = once(child, "exit");
  child.kill("SIGTERM");
  // The reader is slow: the answer is still on its way when the server stops.
  const answer = await reply;
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal((await answer.text()).length, 4_000_000);
  const done = Date.now();
  assert.deepEqual(await stopped, [0, null]);
  assert.ok(Date.now() - done < 5000, "an open connection held the process");
});
