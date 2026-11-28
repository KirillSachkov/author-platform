import type {
  Method,
  Part,
} from "../../../../../packages/contracts/commerce.js";
export function configuredMethods(): Method[] {
  return [
    ...(process.env.TBANK_TERMINAL && process.env.TBANK_PASSWORD
      ? ["tbank" as const]
      : []),
    ...(process.env.TEST_BANK_URL && process.env.TEST_BANK_SECRET
      ? ["test" as const]
      : []),
  ];
}
export function enabledMethods(parts: Part[] = []) {
  const monthly = parts.some((p) => p.kind === "club" && p.months === 1);
  const disabled = (process.env.BANK_DISABLED_METHODS ?? "").split(",");
  return configuredMethods().filter(
    (m) => !disabled.includes(m) && (!monthly || m === "tbank"),
  );
}
