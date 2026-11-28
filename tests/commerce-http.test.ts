import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { serveCommerce } from "../apps/web/commerce-page.js";

await test("the publication route forwards a full Unicode offer", async () => {
  const title = "界".repeat(200);
  const body = JSON.stringify({
    title,
    amount: 100,
    parts: Array.from({ length: 50 }, () => ({
      kind: "community",
      title,
      id: randomUUID(),
      days: null,
    })),
  });
  const upstream = createServer((req, res) => {
    req.pipe(res);
  });
  const web = createServer((req, res) => {
    serveCommerce(req, res).catch(() => res.destroy());
  });
  const previous = process.env.API_URL;
  try {
    const address = async (server: typeof web) => {
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const addr = server.address();
      assert(addr && typeof addr === "object");
      return "http://127.0.0.1:" + addr.port;
    };
    process.env.API_URL = await address(upstream);
    const origin = await address(web);
    const response = await fetch(origin + "/api/v1/commerce/offers", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body,
    });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), body);
  } finally {
    if (previous === undefined) delete process.env.API_URL;
    else process.env.API_URL = previous;
    web.close();
    upstream.close();
  }
});
