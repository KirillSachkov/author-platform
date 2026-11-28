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
  const outcome = process.argv[2] ?? "delivered";
  if (outcome === "unavailable")
    throw new Error("Controlled delivery unavailable");
  if (outcome !== "rejected" && outcome !== "delivered")
    throw new Error("Unknown controlled response");
  await result.acknowledge(outcome);
  console.log(
    JSON.stringify({
      ...result.reply,
      outcome,
      method: message.method,
      accountUrl: process.env.TELEGRAM_ACCOUNT_URL,
    }),
  );
}
