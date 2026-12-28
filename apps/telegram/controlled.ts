import { blockOf, rememberSender, reportBlock, reviewNames } from "./names.js";
import {
  processUpdate,
  delivery,
  acknowledgeFunnel,
  claimFunnel,
  mediaFor,
  dispatchFunnel,
  funnelMessage,
  funnelOfferUrl,
} from "./delivery.js";
if (process.env.TELEGRAM_CONFIG_FILE || process.env.TELEGRAM_BOT_ID)
  throw new Error("Controlled mode required");
const command = process.argv[2];
if (command === "reserve" || command === "previous-reserve") {
  console.log(JSON.stringify(await claimFunnel(false, command === "reserve")));
} else if (command === "dispatch") {
  const id = process.argv[3];
  if (!id) throw new Error("Expected a reservation ID");
  const outcome = process.argv[4] === "relay" ? undefined : "delivered";
  const dispatch = await dispatchFunnel(id, outcome);
  if (dispatch === "send") await acknowledgeFunnel(id, "delivered");
  console.log(JSON.stringify(dispatch));
} else if (command === "names") {
  // What Telegram would tell about each chat. A chat missing here does not exist.
  const chats = JSON.parse(process.argv[3] ?? "{}") as Record<string, object>;
  const reviewed = await reviewNames(
    (id) =>
      Promise.resolve(chats[id] ? { id: Number(id), ...chats[id] } : null),
    () => Promise.resolve(),
  );
  console.log(JSON.stringify({ reviewed }));
} else if (command === "tick" || command === "legacy-tick") {
  const outcome = process.argv[3] ?? "delivered";
  if (
    outcome !== "delivered" &&
    outcome !== "rejected" &&
    outcome !== "unknown"
  )
    throw new Error("Unknown controlled response");
  for (;;) {
    const legacy = command === "legacy-tick";
    const job = await claimFunnel(legacy);
    if (!job) {
      console.log(JSON.stringify({ kind: "idle" }));
      break;
    }
    const message = funnelMessage(job, await mediaFor(job));
    const dispatch = legacy ? "send" : await dispatchFunnel(job.id, outcome);
    if (dispatch === "stale" || dispatch === "suppressed") continue;
    if (dispatch === "send") await acknowledgeFunnel(job.id, outcome);
    console.log(
      JSON.stringify({
        ...job,
        outcome,
        method: message.method,
        offerUrl: funnelOfferUrl(job.offer, job.previewOffer),
      }),
    );
    break;
  }
} else {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin as AsyncIterable<Buffer>)
    chunks.push(chunk);
  const update: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const result = await processUpdate(
    update,
    process.argv[3] === "notice" ? 0 : undefined,
  );
  await rememberSender(update);
  const change = blockOf(update);
  if (change) await reportBlock(change.id, change.blocked);
  if (!result) console.log(JSON.stringify({ kind: "ignored" }));
  else if ("queued" in result) console.log(JSON.stringify({ kind: "queued" }));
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
}
