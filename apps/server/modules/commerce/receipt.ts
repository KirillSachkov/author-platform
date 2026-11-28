export interface Receipt {
  kind: "payment" | "refund";
  status: "issued" | "unavailable";
  id: string | null;
  url: string | null;
}
