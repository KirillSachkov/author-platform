import type { MergePreview } from "../contracts/contact-result.js";
import type { TransactionQuery } from "./transaction-query.js";

// The existing Telegram account keeps its ID and community binding.
export type AccountPair = { source: string; destination: string };
export type PrepareAccountMerge = (
  query: TransactionQuery,
  pair: AccountPair,
) => Promise<{
  summary: Omit<MergePreview, "email" | "telegramId">;
  facts: string[];
  apply(): Promise<void>;
} | null>;
