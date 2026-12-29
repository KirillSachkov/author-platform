import {
  matchesAmount,
  type Status,
  type Result,
  type BankEvent,
} from "./payment-event.js";
import type { BoundCard } from "./card-refusals.js";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Attempt, RefundPayment, RefundRequest } from "./database.js";
import { payformLink } from "./prodamus.js";
import { bankDispatcher, type TrustedRequest } from "./bank-trust.js";
import { configuredMethods } from "./methods.js";
import type { Method } from "../../../../../packages/contracts/commerce.js";
import { receiptDestination, type FiscalOrder } from "../receipt.js";

const external = z
  .union([z.string().min(1).max(100), z.int().nonnegative()])
  .transform(String);
const paymentUrl = z.url({ protocol: /^https$/ });
const bankId = z
  .union([z.string().regex(/^[1-9][0-9]{0,29}$/), z.int().positive()])
  .transform(String);
const bankNotice = z.object({
  OrderId: z.uuid(),
  PaymentId: external,
  Amount: z.int().nonnegative(),
  Status: z.string(),
  TerminalKey: z.string(),
  ErrorCode: external.optional(),
  CardId: bankId.optional().catch(undefined),
  Pan: z.string().optional().catch(undefined),
  RebillId: bankId.optional().catch(undefined),
  Success: z
    .union([z.boolean(), z.enum(["true", "false"])])
    .transform((v) => v === true || v === "true"),
  Currency: z
    .union([z.literal("RUB"), z.literal("643"), z.literal(643)])
    .optional(),
});
const fiscalNotice = z.object({
  Type: external.transform((type) => type.toLowerCase()),
  FiscalDocumentNumber: external.nullish(),
  Url: z.unknown().optional(),
});

function normal(status: string): Status | "authorizing" | undefined {
  switch (status) {
    case "CONFIRMED":
      return "paid";
    case "REFUNDED":
      return "refunded";
    case "NEW":
    case "FORM_SHOWED":
      return "pending";
    case "PREAUTHORIZING":
    case "AUTHORIZING":
    case "PAY_CHECKING":
    case "3DS_CHECKING":
    case "3DS_CHECKED":
    case "CONFIRM_CHECKING":
    case "REVERSING":
      return "authorizing";
    case "AUTHORIZED":
    case "CONFIRMING":
      return "authorized";
    case "REJECTED":
    case "CANCELED":
    case "REVERSED":
    case "DEADLINE_EXPIRED":
      return "failed";
  }
  return undefined;
}
function cardKey(terminal: string, id: string, mask?: string): BoundCard {
  const key = createHash("sha256")
    .update(["card", terminal, id].join("\0"))
    .digest("hex");
  const last4 = /^\d{0,8}\*{2,15}(\d{4})$/.exec(mask ?? "")?.[1];
  return last4 ? { key, last4 } : { key };
}
function bankEvent(value: unknown): BankEvent | undefined {
  const parsed = bankNotice.safeParse(value);
  if (!parsed.success || parsed.data.TerminalKey !== process.env.TBANK_TERMINAL)
    return;
  const b = parsed.data;
  const reference = { id: b.OrderId, external: b.PaymentId, amount: b.Amount };
  if (b.Status === "RECEIPT") {
    const fiscal = fiscalNotice.safeParse(value);
    if (!fiscal.success || b.Amount === 0) return;
    const { Type, FiscalDocumentNumber, Url } = fiscal.data;
    const kind = ["2", "incomereturn", "sellreturn"].includes(Type)
      ? "refund"
      : ["1", "income", "sell"].includes(Type)
        ? "payment"
        : undefined;
    if (!kind) return;
    const issued = b.Success && b.ErrorCode === "0";
    return {
      ...reference,
      status: "receipt",
      receipt: {
        kind,
        status: issued ? "issued" : "unavailable",
        id: FiscalDocumentNumber ?? null,
        url: issued ? (paymentUrl.safeParse(Url).data ?? null) : null,
      },
    };
  }
  if (
    ["AUTH_FAIL", "REFUNDING", "PARTIAL_REFUNDED", "PARTIAL_REVERSED"].includes(
      b.Status,
    )
  )
    return { ...reference, status: "review" };
  const status = normal(b.Status);
  if (
    status &&
    (b.Amount > 0 || status === "refunded" || b.Status === "REVERSED") &&
    ((b.Success && (!b.ErrorCode || b.ErrorCode === "0")) ||
      status === "failed")
  )
    return {
      ...reference,
      // Fence retries while authorization is open without trusting an early binding.
      status: status === "authorizing" ? "authorized" : status,
      ...(b.Status === "DEADLINE_EXPIRED" ? { expired: true as const } : {}),
      ...(b.Status === "CANCELED" ? { closed: true as const } : {}),
      ...(status === "authorized" || status === "paid"
        ? {
            ...(b.RebillId ? { rebill: b.RebillId } : {}),
            ...(b.CardId
              ? { card: cardKey(b.TerminalKey, b.CardId, b.Pan) }
              : {}),
          }
        : {}),
    };
  return undefined;
}
function result(value: unknown) {
  const event = bankEvent(value);
  if (event && ("rebill" in event || "card" in event)) {
    const fields = z.record(z.string(), z.unknown()).parse(value);
    if (!equal(fields.Token, token(fields, process.env.TBANK_PASSWORD!))) {
      delete event.rebill;
      delete event.card;
    }
  }
  return event?.status === "receipt" || event?.status === "review"
    ? undefined
    : event;
}
// A declined card leaves the form of a purchase open for another try. Nothing is paid, and
// the order goes on through the same payment only. A renewal has no form to come back to.
function declinedTry(a: Attempt, value: unknown): Result | undefined {
  const parsed = bankNotice.safeParse(value);
  if (
    a.method === "card-renewal" ||
    !parsed.success ||
    parsed.data.Status !== "AUTH_FAIL" ||
    parsed.data.TerminalKey !== process.env.TBANK_TERMINAL
  )
    return;
  const { OrderId, PaymentId, Amount } = parsed.data;
  return {
    id: OrderId,
    external: PaymentId,
    amount: Amount,
    status: "pending",
    declined: true,
  };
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
  state: z.enum(["paid", "pending", "authorized", "failed", "refunded"]),
});
const testReceipt = z.strictObject({
  ...testState.shape,
  state: z.literal("receipt"),
  receipt: z.strictObject({
    kind: z.enum(["payment", "refund"]),
    status: z.enum(["issued", "unavailable"]),
    id: external.nullable(),
    url: paymentUrl.nullable(),
  }),
});
function secondary(value: unknown) {
  const b = testState.parse(value);
  return { id: b.id, external: b.reference, amount: b.amount, status: b.state };
}
function parseNotice(
  connection: Method,
  raw: string,
  headers: Headers,
): BankEvent | undefined {
  if (!configuredMethods().includes(connection)) return;
  if (connection === "prodamus") return;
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
    const value: unknown = JSON.parse(raw);
    const fiscal = testReceipt.safeParse(value);
    if (fiscal.success) {
      const b = fiscal.data;
      return {
        id: b.id,
        external: b.reference,
        amount: b.amount,
        status: b.state,
        receipt: b.receipt,
      };
    }
    return secondary(value);
  }
  const fields = z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
  if (!equal(fields.Token, token(fields, process.env.TBANK_PASSWORD!))) return;
  return bankEvent(fields);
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
  options: TrustedRequest = {},
): Promise<unknown> {
  const r = await fetch(endpoint, {
    ...options,
    method: "POST",
    headers: { "content-type": "application/json", ...options.headers },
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
    { dispatcher: bankDispatcher },
  );
}
function testBank(action: string, body: unknown) {
  return post(process.env.TEST_BANK_URL + "/" + action, body, {
    headers: { authorization: "Bearer " + process.env.TEST_BANK_SECRET },
  });
}
const fiscalSettings = z.object({
  taxation: z.enum([
    "osn",
    "usn_income",
    "usn_income_outcome",
    "esn",
    "patent",
    "ausn_income",
    "ausn_income_outcome",
  ]),
  tax: z.enum(["none", "vat0", "vat5", "vat7", "vat10", "vat20", "vat22"]),
});

function receiptPayload(sale: FiscalOrder) {
  const taxation = process.env.TBANK_RECEIPT_TAXATION;
  const tax = process.env.TBANK_RECEIPT_TAX;
  if (!taxation && !tax) return {};
  const fiscal = fiscalSettings.parse({ taxation, tax });
  const contact = receiptDestination(sale);
  return {
    Receipt: {
      ...(contact.includes("@") ? { Email: contact } : { Phone: contact }),
      Taxation: fiscal.taxation,
      Items: [
        {
          Name: [...sale.title].slice(0, 128).join(""),
          Price: sale.amount,
          Quantity: 1,
          MeasurementUnit: "шт",
          Amount: sale.amount,
          Tax: fiscal.tax,
          PaymentMethod: "full_payment",
          PaymentObject: "service",
        },
      ],
    },
  };
}

export async function initialize(a: Attempt & FiscalOrder) {
  if (a.connection === "prodamus") return payformLink(a);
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
        DATA: {
          OperationInitiatorType:
            a.method === "card-parent"
              ? "1"
              : a.method === "card-renewal"
                ? "R"
                : "0",
        },
        ...(a.method === "card-parent"
          ? { Recurrent: "Y", CustomerKey: z.uuid().parse(a.binding_customer) }
          : {}),
        ...receiptPayload(a),
        ...(origin
          ? {
              SuccessURL: new URL(
                "/orders/" + a.order_id + "?return=payment",
                origin,
              ).href,
              // No payment is on its way: the order opens in its own state and says how to go on.
              FailURL: new URL("/orders/" + a.order_id, origin).href,
              NotificationURL: new URL("/billing/tbank/notification", origin)
                .href,
            }
          : {}),
      }),
    );
  return { external: r.PaymentId, url: r.PaymentURL };
}
export async function chargeRenewal(payment: string, rebill: string) {
  await bank("Charge", { PaymentId: payment, RebillId: rebill });
}
function absentOrder(value: unknown, order: string) {
  return z
    .object({
      Success: z.union([z.literal(false), z.literal("false")]),
      ErrorCode: z.union([z.literal("335"), z.literal(335)]),
      OrderId: z.literal(order).optional(),
      TerminalKey: z.literal(process.env.TBANK_TERMINAL!).optional(),
    })
    .safeParse(value).success;
}
// Only a fresh per-attempt namespace can establish a binding without a
// signed notice. Never infer one from a shared customer or a masked PAN.
async function recoverBinding(a: Attempt, raw: unknown, payment: Result) {
  const customer = a.binding_customer;
  if (
    !customer ||
    !a.terminal ||
    !a.needs_binding ||
    a.method !== "card-parent" ||
    a.terminal !== process.env.TBANK_TERMINAL ||
    payment.status !== "paid" ||
    payment.rebill
  )
    return;
  const source = z
    .object({
      CardId: bankId.optional(),
      CustomerKey: z.literal(customer).optional(),
      RebillId: z.undefined().optional(),
      Token: z.undefined().optional(),
    })
    .safeParse(raw);
  if (!source.success) return;
  const cards = z
    .tuple([
      z.object({
        Status: z.literal("A"),
        CardId: bankId,
        RebillId: bankId,
        Pan: z.string().optional(),
        CustomerKey: z.literal(customer).optional(),
        TerminalKey: z.literal(a.terminal).optional(),
      }),
    ])
    .safeParse(
      await bank("GetCardList", { CustomerKey: customer }).catch(
        () => undefined,
      ),
    );
  if (!cards.success) return;
  const [card] = cards.data;
  if (source.data.CardId && card.CardId !== source.data.CardId) return;
  payment.rebill = card.RebillId;
  payment.card = cardKey(a.terminal, card.CardId, card.Pan);
}

export async function reconcile(
  a: Attempt,
  remember?: (id: string, refs: string[]) => Promise<void>,
): Promise<
  | "missing"
  | { states: Result[]; retry: boolean; unavailable?: string[] }
  | undefined
> {
  if (a.connection === "prodamus") return;
  if (a.terminal && a.terminal !== process.env.TBANK_TERMINAL) return;
  if (!configuredMethods().includes(a.connection)) return;
  if (a.connection === "test") {
    const reply = await testBank("lookup", { id: a.id });
    if (
      z
        .strictObject({ id: z.literal(a.id), state: z.literal("missing") })
        .safeParse(reply).success
    )
      return "missing";
    return { states: [secondary(reply)], retry: false };
  }
  const ids = new Set([
    ...(a.external_id ? [a.external_id] : []),
    ...(a.discovered ?? []),
  ]);
  const reply = await bank("CheckOrder", { OrderId: a.id }).catch(
    () => undefined,
  );
  const found = z
    .object({
      Success: z.literal(true),
      TerminalKey: z.literal(process.env.TBANK_TERMINAL!),
      OrderId: z.literal(a.id),
      Payments: z.array(z.object({ PaymentId: external })).max(100),
    })
    .safeParse(reply);
  let retry = !found.success;
  if (found.success) {
    for (const payment of found.data.Payments) ids.add(payment.PaymentId);
    if (!ids.size) return "missing";
    if (
      remember &&
      found.data.Payments.some(
        (p) =>
          p.PaymentId !== a.external_id && !a.discovered?.includes(p.PaymentId),
      )
    )
      await remember(a.id, [...ids]);
  } else if (!ids.size && absentOrder(reply, a.id)) return "missing";
  const states: Result[] = [];
  const unavailable: string[] = [];
  for (const id of ids) {
    const raw = await bank("GetState", { PaymentId: id }).catch(
      () => undefined,
    );
    const state = result(raw) ?? declinedTry(a, raw);
    if (
      state?.external === id &&
      state.id === a.id &&
      matchesAmount(a.connection, a.amount, state)
    ) {
      if (
        !retry &&
        ids.size === 1 &&
        found.success &&
        found.data.Payments.length === 1
      )
        await recoverBinding(a, raw, state);
      states.push(state);
    } else {
      unavailable.push(id);
      retry = true;
    }
  }
  return { states, retry, ...(unavailable.length ? { unavailable } : {}) };
}

/**
 * Asks the bank to close a form that nobody has paid. The same request returns the money of a
 * paid one, so it is sent only right after the bank has said that nothing was tried on the form.
 * Its answer proves nothing: the caller reads the result from the bank again.
 */
export async function closeUnpaid(a: Attempt, before: () => Promise<void>) {
  if (
    a.connection !== "tbank" ||
    !a.external_id ||
    (a.discovered ?? []).some((id) => id !== a.external_id) ||
    (a.terminal && a.terminal !== process.env.TBANK_TERMINAL)
  )
    return;
  const form = bankNotice.safeParse(
    await bank("GetState", { PaymentId: a.external_id }).catch(() => undefined),
  );
  if (
    !form.success ||
    !form.data.Success ||
    !["NEW", "FORM_SHOWED"].includes(form.data.Status) ||
    form.data.TerminalKey !== process.env.TBANK_TERMINAL ||
    form.data.OrderId !== a.id ||
    form.data.PaymentId !== a.external_id ||
    form.data.Amount !== a.amount
  )
    return;
  await before();
  await bank("Cancel", { PaymentId: a.external_id }).catch(() => undefined);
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

// A signed confirmation may be delivered after the bank has already refunded.
export async function verifiedNotice(r: Result) {
  const state = result(await bank("GetState", { PaymentId: r.external }));
  if (
    !!state &&
    state.id === r.id &&
    state.external === r.external &&
    matchesAmount("tbank", r.amount, state) &&
    (state.status === r.status ||
      (r.status === "paid" && state.status === "refunded"))
  )
    return state;
  return undefined;
}

export async function cancelPayment(payment: RefundRequest) {
  if (
    payment.connection === "prodamus" ||
    (payment.connection === "tbank" &&
      payment.terminal &&
      payment.terminal !== process.env.TBANK_TERMINAL) ||
    !configuredMethods().includes(payment.connection)
  )
    return "pending";
  const {
    attempt_id: id,
    external_id: reference,
    request_id: requestId,
    amount,
  } = payment;
  if (payment.connection === "test") {
    const reply = z
      .strictObject({
        id: z.literal(id),
        reference: z.literal(reference),
        amount: z.literal(amount),
        currency: z.literal("RUB"),
        status: z.enum(["pending", "confirmed", "failed"]),
      })
      .parse(
        await testBank("refund", {
          id,
          reference,
          requestId,
          amount,
          currency: "RUB",
        }),
      );
    return reply.status;
  }
  // Legacy one-off attempts predate stored terminal keys. Resolve the original
  // merchant order and amount at this terminal before any mutating request.
  if (
    !payment.terminal &&
    !(await verifiedCharge({ id, external: reference, amount, status: "paid" }))
  )
    return "pending";
  const response = z
    .object({
      OrderId: z.literal(id),
      TerminalKey: z.literal(process.env.TBANK_TERMINAL!),
      PaymentId: external,
      Success: z.union([z.boolean(), z.enum(["true", "false"])]),
      Status: z.string(),
      ErrorCode: external,
      OriginalAmount: z.literal(amount),
      NewAmount: z.int().nonnegative(),
    })
    .parse(
      await bank("Cancel", {
        PaymentId: reference,
        Amount: amount,
        ExternalRequestId: requestId,
        ...receiptPayload(payment),
      }),
    );
  if (response.PaymentId !== reference) return "pending";
  if (response.Success === true || response.Success === "true") {
    return response.Status === "REFUNDED" &&
      response.ErrorCode === "0" &&
      response.NewAmount === 0
      ? "confirmed"
      : "pending";
  }
  return response.Status === "CONFIRMED" &&
    response.ErrorCode !== "0" &&
    response.NewAmount === amount
    ? "failed"
    : "pending";
}

export async function refundedState(payment: RefundPayment) {
  if (
    payment.connection === "prodamus" ||
    (payment.connection === "tbank" &&
      payment.terminal &&
      payment.terminal !== process.env.TBANK_TERMINAL) ||
    !configuredMethods().includes(payment.connection)
  )
    return false;
  const state =
    payment.connection === "test"
      ? secondary(await testBank("lookup", { id: payment.attempt_id }))
      : result(await bank("GetState", { PaymentId: payment.external_id }));
  return (
    state?.status === "refunded" &&
    state.id === payment.attempt_id &&
    state.external === payment.external_id &&
    matchesAmount(payment.connection, payment.amount, state)
  );
}
