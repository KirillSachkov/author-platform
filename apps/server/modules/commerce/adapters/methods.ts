import {
  recurringClub,
  type Method,
  type Part,
} from "../../../../../packages/contracts/commerce.js";
import { checkoutOrigin, payform, minimumPayformAmount } from "./prodamus.js";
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
        (checkoutOrigin() &&
          (amount === undefined || amount >= minimumPayformAmount))) &&
      (!recurring || m === "tbank"),
  );
}

export function canResume(method: Method, pending: Method[], course: boolean) {
  if (!pending.length) return true;
  if (course || method === "prodamus" || pending.includes("prodamus"))
    return pending.includes(method);
  return true;
}
