// Run in a fresh API-container process for each step. Only provider I/O is controlled.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const input = JSON.parse(readFileSync(0, "utf8"));
process.env.KINESCOPE_DELETE_TOKEN="synthetic-delete";
process.env.KINESCOPE_PROJECT_ID = input.project;
process.env.KINESCOPE_API_TOKEN = "synthetic-provider-token";
process.env.KINESCOPE_WEBHOOK_CREDENTIALS = "synthetic:fixture";
const { handleMaterials, videoWebhook } =
  await import("../apps/server/modules/materials/index.js");
const webhook = (valid) =>
  videoWebhook(
    new Request("http://localhost/integrations/kinescope/v1/webhook", {
      method: "POST",
      headers: {
        authorization: valid
          ? "Basic " + Buffer.from("synthetic:fixture").toString("base64")
          : "",
      },
      body: JSON.stringify({
        event: "media.update.status",
        data: { id: input.external, status: "done" },
      }),
    }),
  );
let starts = 0,
  reads = 0;
globalThis.fetch = async (url, options) => {
  if (options.method === "HEAD") {
    assert.equal(new URL(url).hostname, "eu-uploader-1.kinescope.io");
    assert.equal(new Headers(options.headers).get("authorization"), null);
    return new Response(null, {
      status: input.mode === "expired" ? 410 : 200,
      headers: { "Upload-Offset": "0" },
    });
  }
  if(options.method==="DELETE"){
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer synthetic-delete");
    assert.equal(new URL(url).pathname,"/v1/videos/"+input.external);
    return Response.json({data:{success:true}});
  }
  assert.equal(
    options.headers.Authorization,
    "Bearer synthetic-provider-token",
  );
  const target = new URL(url);
  if (target.hostname === "uploader.kinescope.io") {
    assert.equal(target.pathname, "/v2/init");
    starts++;
    if (input.mode === "unknown") throw new Error("synthetic lost reply");
    if (input.mode === "rejected") return new Response(null, { status: 403 });
    if (input.mode === "early") assert.equal((await webhook(true)).status, 200);
    return Response.json({
      data: {
        id: input.external,
        endpoint: "https://eu-uploader-1.kinescope.io/v2/upload/synthetic",
      },
    });
  }
  assert.equal(target.hostname, "api.kinescope.io");
  if(target.pathname==="/v1/projects/"+input.project)return Response.json({data:{id:input.project,encrypted:input.encrypted===true}});
  reads++;
  if (target.pathname === "/v1/videos") {
    const match = {
      id: input.external,
      title: target.searchParams.get("q"),
      project_id: input.project,
    };
    return Response.json({
      data: [match],
      meta: { pagination: { total: input.mode === "ambiguous" ? 2 : 1 } },
    });
  }
  assert.equal(target.pathname, "/v1/videos/" + input.external);
  let state = input.state;
  if (input.mode === "race" && reads === 1) {
    const poll = await handleMaterials(
      new Request("http://localhost/api/v1/materials", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: input.cookie },
        body: JSON.stringify(input.command),
      }),
    );
    assert.equal((await poll.json()).attempt.state, "processing");
  } else if (input.mode === "race" && reads === 2) {
    state = "processing";
  }
  return Response.json({
    data: {
      id: input.external,
      project_id:
        input.mode === "mismatch" ? crypto.randomUUID() : input.project,
      status: state,

      title: input.title ?? "synthetic",
      embed_link: "https://kinescope.io/embed/synthetic",
    },
  });
};
const reply =
  input.webhook !== undefined
    ? await webhook(input.webhook)
    : await handleMaterials(
        new Request("http://localhost/api/v1/materials", {
          method: "POST",
          headers: { "content-type": "application/json", Cookie: input.cookie },
          body: JSON.stringify(input.command),
        }),
      );
console.log(
  JSON.stringify({
    code: reply.status,
    body: await reply.text(),
    starts,
    reads,
  }),
);
