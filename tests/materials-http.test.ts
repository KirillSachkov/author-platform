import assert from "node:assert/strict";
import test from "node:test";
import { handleMaterials } from "../apps/server/modules/materials/index.js";

await test("direct draft and attachment requests require an author before lookup", async () => {
  for (const path of [
    "/api/v1/materials",
    "/api/v1/materials/00000000-0000-4000-8000-000000000001/assets/00000000-0000-4000-8000-000000000002",
  ]) {
    const reply = await handleMaterials(
      new Request("http://localhost" + path, {
        method: path.endsWith("materials") ? "POST" : "GET",
      }),
    );
    assert.equal(reply.status, 401);
  }
});

import { json, startWebFixture } from "./web-auth.fixture.js";
await test("a guest opening the draft page sees a sign-in link and 401", async () => {
  const web = await startWebFixture((_req, res) =>
    json(res, 401, { error: "sign_in_required" }),
  );
  try {
    const response = await fetch(web.url + "/author/materials");
    assert.equal(response.status, 401);
    assert.match(await response.text(), /href="\/account"/);
  } finally {
    await web.close();
  }
});

await test("a guest in the knowledge section is told about materials, not a course", async () => {
  let status = 401;
  const web = await startWebFixture((_req, res) =>
    json(res, status, { error: "unavailable" }),
  );
  try {
    const guest = await fetch(web.url + "/courses/library");
    assert.equal(guest.status, 401);
    const page = await guest.text();
    assert.match(page, /Войди, чтобы открыть материалы/);
    assert.match(page, /data-learning-sign-in href="\/account\?returnTo=/);
    status = 503;
    const outage = await fetch(web.url + "/courses/library");
    assert.equal(outage.status, 503);
    assert.match(await outage.text(), /Материалы временно недоступны/);
  } finally {
    await web.close();
  }
});
