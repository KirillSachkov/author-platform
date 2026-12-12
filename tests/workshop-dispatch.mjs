// Run in the light stand API container with synthetic providers only.
import assert from "node:assert/strict";
import { dispatchWorkshopNotice } from "../dist/apps/server/modules/funnels/index.js";
assert.ok(!process.env.TELEGRAM_BOT_ID && !process.env.TELEGRAM_CONFIG_FILE);
const messages = [];
globalThis.fetch = async (url, options) => {
  assert.equal(String(url), "http://telegram:8081/funnel-delivery");
  messages.push(JSON.parse(options.body).delivery);
  return new Response(JSON.stringify(process.argv[2] ?? "delivered"), {
    headers: { "X-Telegram-Dispatch": "started" },
  });
};
for (let i = 0; i < 30 && (await dispatchWorkshopNotice()); i++)
  assert.ok(i < 29);
console.log(JSON.stringify(messages));
