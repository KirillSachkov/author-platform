import type { BoundCard } from "./card-refusals.js";
import type { Receipt } from "../receipt.js";
import type { Method } from "../../../../../packages/contracts/commerce.js";

export type Status = "paid" | "pending" | "authorized" | "failed" | "refunded";
export interface PaymentReference {
  id: string;
  external: string;
  amount: number;
}
export interface Result extends PaymentReference {
  status: Status;
  rebill?: string;
  card?: BoundCard;
  /** Failed because the time of the bank form ran out. */
  expired?: true;
  /** Failed because the form was closed before anyone paid. */
  closed?: true;
  /** The bank answered the last card with a refusal, and its form takes another one. */
  declined?: true;
}
export type Review = PaymentReference & { status: "review" };
export type BankEvent =
  | Result
  | Review
  | (PaymentReference & { status: "receipt"; receipt: Receipt });

export function matchesAmount(
  method: Method,
  expected: number,
  event: Result | Review,
) {
  return (
    event.amount === expected ||
    (method === "tbank" &&
      ((event.amount === 0 &&
        (event.status === "failed" || event.status === "refunded")) ||
        (event.status === "review" && event.amount <= expected)))
  );
}
