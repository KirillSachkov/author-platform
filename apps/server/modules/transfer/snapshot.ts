import { createHmac } from "node:crypto";

export class TransferError extends Error {}

// The digest of the finished transfer is stored in the database: keep the form of the text.
export function privateHash(seed: string, object: unknown) {
  const text = JSON.stringify(object, (_, v: unknown) => {
    if (v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(
        Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    return v;
  });
  return createHmac("sha256", seed).update(text).digest("hex");
}
