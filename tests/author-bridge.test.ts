import { createServer, type Server, type RequestListener } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import test from "node:test";
import {
  endpointPath,
  invokePath,
  profilesPath,
} from "../packages/contracts/author-connections.js";
import { proxyAuthorClient } from "../apps/web/author-client-proxy.js";
import { isAccountApiRoute } from "../apps/web/auth-proxy.js";
async function listen(handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  return { server, origin: "http://127.0.0.1:" + address.port };
}
async function close(server: Server) {
  server.close();
  await once(server, "close");
}
await test("client proxy forwards only remote credentials to two fixed routes and never creates an owner session", async () => {
  const seen: string[] = [];
  const plans: unknown[] = [];
  const bearer = "Bearer remote-" + "X".repeat(43);
  const api = await listen((req, res) => {
    assert.equal(req.headers["x-custom"], undefined);
    assert.equal(req.headers.cookie, undefined);
    assert.equal(
      req.headers.authorization,
      req.method === "GET" ? undefined : bearer,
    );
    plans.push(req.headers["x-club-plans"]);
    seen.push(req.url ?? "");
    res
      .writeHead(200, {
        "content-type": "application/json",
        "set-cookie": "fake=1",
      })
      .end("{}");
  });
  const prior = process.env.API_URL;
  process.env.API_URL = api.origin;
  const web = await listen((req, res) => {
    if (isAccountApiRoute(req)) {
      res.writeHead(418).end();
      return;
    }
    proxyAuthorClient(req, res).catch(() => res.destroy());
  });
  try {
    assert.equal((await fetch(web.origin + profilesPath)).status, 418);
    const get = await fetch(web.origin + endpointPath);
    assert.equal(get.status, 200);
    assert.equal(get.headers.get("set-cookie"), null);
    const post = (headers: Record<string, string>, path = invokePath) =>
      fetch(web.origin + path, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: "{}",
      });
    for (const headers of [
      {},
      { authorization: "Bearer " + "X".repeat(43) },
      { authorization: bearer, cookie: "demo=1" },
      { authorization: bearer, origin: web.origin },
    ]) {
      assert.equal((await post(headers)).status, 401);
    }
    assert.equal(
      (await post({ authorization: bearer }, "/api/v1/delegation/local"))
        .status,
      404,
    );
    const reply = await post({ authorization: bearer, "x-custom": "forged" });
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("set-cookie"), null);
    assert.deepEqual(seen, [endpointPath, invokePath]);
    // What the client can read is told to the API as the client said it.
    await post({ authorization: bearer, "x-club-plans": "3" });
    assert.deepEqual(plans, [undefined, undefined, "3"]);
  } finally {
    if (prior === undefined) delete process.env.API_URL;
    else process.env.API_URL = prior;
    await Promise.all([close(api.server), close(web.server)]);
  }
});
