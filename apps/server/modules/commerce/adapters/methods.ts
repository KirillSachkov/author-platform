import {
  recurringClub,
  type Method,
  type Part,
} from "../../../../../packages/contracts/commerce.js";
import { checkoutOrigin, payform } from "./prodamus.js";
export function terminalFor(method: Method) {
  return method === "prodamus"
    ? payform()?.domain
    : method === "tbank"
      ? process.env.TBANK_TERMINAL
      : undefined;
}
export function configuredMethods(): Method[] {
  return [
    ...(process.env.TBANK_TERMINAL && process.env.TBANK_PASSWORD
      ? ["tbank" as const]
      : []),
    ...(payform() ? ["prodamus" as const] : []),
    ...(process.env.TEST_BANK_URL && process.env.TEST_BANK_SECRET
      ? ["test" as const]
      : []),
  ];
}
export function enabledMethods(parts: Part[] = [], amount?: number) {
  const recurring = recurringClub(parts);
  const disabled = (process.env.BANK_DISABLED_METHODS ?? "").split(",");
  return configuredMethods().filter(
    (m) =>
      !disabled.includes(m) &&
      (m !== "prodamus" ||
        (checkoutOrigin() && (amount === undefined || amount >= 10000))) &&
      (!recurring || m === "tbank"),
  );
}
