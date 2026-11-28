import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Attempt } from "./database.js";
import type { Method } from "../../../../../packages/contracts/commerce.js";

const external = z
  .union([z.string().min(1).max(100), z.int().nonnegative()])
  .transform(String);
const paymentUrl = z.url({ protocol: /^https$/ });
const bankNotice = z.object({
  OrderId: z.uuid(),
  PaymentId: external,
  Amount: z.int().positive(),
  Status: z.string(),
  TerminalKey: z.string(),
  Success: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((v) => v === true || v === "true"),
  Currency: z
    .union([z.literal("RUB"), z.literal("643"), z.literal(643)])
    .optional(),
});
type Status = "paid" | "pending" | "authorized" | "failed";
interface Result {
  id: string;
  external: string;
  amount: number;
  status: Status;
}
function normal(status: string): Status | undefined {
  switch (status) {
    case "CONFIRMED":
      return "paid";
    case "NEW":
    case "FORM_SHOWED":
    case "AUTHORIZING":
      return "pending";
    case "AUTHORIZED":
    case "CONFIRMING":
      return "authorized";
    case "REJECTED":
    case "CANCELED":
    case "DEADLINE_EXPIRED":
      return "failed";
  }
  return undefined;
}
function result(value: unknown): Result | undefined {
  const parsed = bankNotice.safeParse(value);
  if (!parsed.success || parsed.data.TerminalKey !== process.env.TBANK_TERMINAL)
    return;
  const b = parsed.data,
    status = normal(b.Status);
  if (status && (b.Success || status === "failed"))
    return { id: b.OrderId, external: b.PaymentId, amount: b.Amount, status };
  return undefined;
}
function token(fields: Record<string, unknown>, password: string) {
  const signed = { ...fields, Password: password };
  return createHash("sha256")
    .update(
      Object.entries(signed)
        .filter(
          ([k, v]) => k !== "Token" && v !== null && typeof v !== "object",
        )
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([, v]) => String(v))
        .join(""),
    )
    .digest("hex");
}
function equal(a: unknown, b: string) {
  return (
    typeof a === "string" &&
    /^[a-f0-9]{64}$/.test(a) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  );
}
const testState = z.strictObject({
  id: z.uuid(),
  reference: external,
  amount: z.int().positive(),
  currency: z.literal("RUB"),
  state: z.enum(["paid", "pending", "authorized", "failed"]),
});
function secondary(value: unknown) {
  const b = testState.parse(value);
  return { id: b.id, external: b.reference, amount: b.amount, status: b.state };
}
function configuredMethods(): Method[] {
  return [
    ...(process.env.TBANK_TERMINAL && process.env.TBANK_PASSWORD
      ? ["tbank" as const]
      : []),
    ...(process.env.TEST_BANK_URL && process.env.TEST_BANK_SECRET
      ? ["test" as const]
      : []),
  ];
}
export function enabledMethods() {
  const disabled = (process.env.BANK_DISABLED_METHODS ?? "").split(",");
  return configuredMethods().filter((m) => !disabled.includes(m));
}
function parseNotice(connection: Method, raw: string, headers: Headers) {
  if (!configuredMethods().includes(connection)) return;
  if (connection === "test") {
    if (
      !equal(
        headers.get("x-payment-signature"),
        createHmac("sha256", process.env.TEST_BANK_SECRET!)
          .update(raw)
          .digest("hex"),
      )
    )
      return;
    return secondary(JSON.parse(raw));
  }
  const fields = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
  if (!equal(fields.Token, token(fields, process.env.TBANK_PASSWORD!))) return;
  return result(fields);
}
export function notice(connection: Method, raw: string, headers: Headers) {
  try {
    return parseNotice(connection, raw, headers);
  } catch {
    return undefined;
  }
}
async function post(
  endpoint: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<unknown> {
  const r = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (!r.ok) throw Error("bank unavailable");
  return r.json();
}
async function bank(action: string, body: Record<string, unknown>) {
  const fields = { ...body, TerminalKey: process.env.TBANK_TERMINAL };
  return post(
    (process.env.TBANK_URL ?? "https://securepay.tinkoff.ru/v2") + "/" + action,
    { ...fields, Token: token(fields, process.env.TBANK_PASSWORD!) },
  );
}
function testBank(action: string, body: unknown) {
  return post(process.env.TEST_BANK_URL + "/" + action, body, {
    authorization: "Bearer " + process.env.TEST_BANK_SECRET,
  });
}
export async function initialize(a: Attempt) {
  if (a.connection === "test") {
    const r = z.object({ reference: external, url: paymentUrl }).parse(
      await testBank("create", {
        id: a.id,
        amount: a.amount,
        currency: "RUB",
      }),
    );
    return { external: r.reference, url: r.url };
  }
  const origin = process.env.BANK_PUBLIC_ORIGIN ?? process.env.COMMERCE_ORIGIN;
  const r = z
    .object({
      Success: z.literal(true),
      PaymentId: external,
      PaymentURL: paymentUrl,
      OrderId: z.literal(a.id),
      Amount: z.literal(a.amount),
      TerminalKey: z.literal(process.env.TBANK_TERMINAL!),
    })
    .parse(
      await bank("Init", {
        OrderId: a.id,
        Amount: a.amount,
        PayType: "O",
        DATA: { OperationInitiatorType: "0" },
        ...(origin
          ? {
              SuccessURL: new URL("/orders/" + a.order_id, origin).href,
              FailURL: new URL("/orders/" + a.order_id, origin).href,
              NotificationURL: new URL("/billing/tbank/notification", origin)
                .href,
            }
          : {}),
      }),
    );
  return { external: r.PaymentId, url: r.PaymentURL };
}
export async function reconcile(a: Attempt) {
  if (!configuredMethods().includes(a.connection)) return;
  if (a.connection === "test") {
    const reply = await testBank("lookup", { id: a.id });
    if (
      z
        .strictObject({ id: z.literal(a.id), state: z.literal("missing") })
        .safeParse(reply).success
    )
      return "missing";
    return secondary(reply);
  }
  let id = a.external_id;
  if (!id) {
    const reply = await bank("CheckOrder", { OrderId: a.id });
    if (
      z
        .object({
          Success: z.union([z.literal(false), z.literal("false")]),
          ErrorCode: z.union([z.literal(335), z.literal("335")]),
        })
        .safeParse(reply).success
    )
      return "missing";
    const found = z
      .object({
        Success: z.literal(true),
        TerminalKey: z.literal(process.env.TBANK_TERMINAL!),
        OrderId: z.literal(a.id),
        Payments: z.array(z.object({ PaymentId: external })).max(100),
      })
      .parse(reply);
    if (found.Payments.length === 0) return "missing";
    if (found.Payments.length !== 1) return;
    id = found.Payments[0]!.PaymentId;
  }
  const state = result(await bank("GetState", { PaymentId: id }));
  return state?.external === id ? state : undefined;
}

export async function verifiedCharge(r: Result) {
  const state = result(await bank("GetState", { PaymentId: r.external }));
  return (
    state?.status === "paid" &&
    state.id === r.id &&
    state.external === r.external &&
    state.amount === r.amount
  );
}
