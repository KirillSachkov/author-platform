import type { z } from "zod";
import { TransferError } from "./modules/transfer/index.js";

// Private operator channel only. Never echo a snapshot, token or driver error.
export async function runOperator<T>(
  schema: z.ZodType<T>,
  invalid: string,
  execute: (command: T) => Promise<unknown>,
) {
  try {
    if (process.argv.length !== 2) throw new TransferError(invalid);
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin as AsyncIterable<Buffer>)
      chunks.push(chunk);
    let raw: unknown;
    try {
      raw = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
      );
    } catch {
      throw new TransferError(invalid);
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new TransferError(invalid);
    console.log(JSON.stringify(await execute(parsed.data)));
  } catch (error) {
    console.error(
      error instanceof TransferError ? error.message : "transfer_unavailable",
    );
    process.exitCode = 1;
  }
}
