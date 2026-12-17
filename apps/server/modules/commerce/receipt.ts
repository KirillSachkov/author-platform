import { receiptContact } from "../../../../packages/contracts/receipt-contact.js";

export interface OrderContacts {
  email: string | null;
  receipt_contact: string | null;
}

export interface FiscalOrder extends OrderContacts {
  amount: number;
  title: string;
}

// Earlier orders used their original verified email snapshot for the receipt.
export function receiptDestination(order: OrderContacts) {
  return receiptContact.parse(order.receipt_contact ?? order.email);
}

export interface Receipt {
  kind: "payment" | "refund";
  status: "issued" | "unavailable";
  id: string | null;
  url: string | null;
}
