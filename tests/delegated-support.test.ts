import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";

const order = "00000000-0000-4000-8000-000000000068";
const detail = {
  order: {
    id: order,
    title: "Практикум",
    email: "student@example.test",
    amount: 100,
    currency: "RUB",
    paid: true,
    issued: true,
    refunded: false,
    accountId: "buyer",
  },
  attempts: [],
  payments: [],
  receipts: [],
};

await test("delegated support returns the card and the delivery receipt after a slow provider response", async () => {
  await Promise.all(
    ["read", "remind"].map(async (action) => {
      const expected = action === "read" ? detail : { state: "delivered" };
      const command =
        action === "read"
          ? { action, id: order }
          : { action, id: order, idempotencyKey: order };
      // The delegated entry point calls the API in its own container. Substitute that HTTP response only.
      const fixture = `import {setTimeout as delay} from "node:timers/promises";
     globalThis.fetch=async (url,options)=>{
       await delay(5200,undefined,{signal:options.signal});
       return Response.json(${JSON.stringify(expected)});
     };`;
      const proc = spawn(
        process.execPath,
        [
          "--import",
          "data:text/javascript," + encodeURIComponent(fixture),
          "dist/apps/server/delegated-read.js",
          "support",
        ],
        { stdio: ["pipe", "pipe", "pipe"] },
      );
      let out = "";
      proc.stdout.on("data", (chunk) => {
        out += String(chunk);
      });
      proc.stdin.end(JSON.stringify({ token: "synthetic", command }));
      assert.equal((await once(proc, "close"))[0], 0);
      assert.deepEqual(JSON.parse(out), { status: 200, view: expected });
    }),
  );
});
