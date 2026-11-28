import { processUpdate, delivery } from "./delivery.js";
if (process.env.TELEGRAM_CONFIG_FILE || process.env.TELEGRAM_BOT_ID)
  throw new Error("Controlled mode required");
const chunks: Buffer[] = [];
for await (const chunk of process.stdin as AsyncIterable<Buffer>)
  chunks.push(chunk);
const result = await processUpdate(
  JSON.parse(Buffer.concat(chunks).toString("utf8")),
);
if (!result) console.log(JSON.stringify({ kind: "ignored" }));
else {
  const message = delivery(result.chat, result.reply);
  await result.acknowledge();
  console.log(JSON.stringify({ ...result.reply, method: message.method }));
}
