import { transferCommand } from "../../packages/contracts/transfer.js";
import { executeTransfer, TransferError } from "./modules/transfer/index.js";

// Private operator channel only. Never echo a snapshot, token or driver error.
async function run() {
  if (process.argv.length !== 2) throw new TransferError("invalid_transfer");
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin as AsyncIterable<Buffer>)
    chunks.push(chunk);
  let raw: unknown;
  try {
    raw = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    throw new TransferError("invalid_transfer");
  }
  const parsed = transferCommand.safeParse(raw);
  if (!parsed.success) throw new TransferError("invalid_transfer");
  console.log(JSON.stringify(await executeTransfer(parsed.data)));
}
await run().catch((error: unknown) => {
  console.error(
    error instanceof TransferError ? error.message : "transfer_unavailable",
  );
  process.exitCode = 1;
});
