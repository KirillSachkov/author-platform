import { recordVisit } from "../activity/index.js";
import { clubCommunityIds } from "../community/index.js";
import { z } from "zod";
import {
  methods,
  offerInput,
} from "../../../../packages/contracts/commerce.js";
import { grantPurchase } from "../access/index.js";
import { resolveAccount, sendTransactionalMail } from "../identity/index.js";
import * as db from "./adapters/database.js";
import type { TransactionQuery } from "../../../../packages/runtime/transaction-query.js";
import {
  enabledMethods,
  verifiedCharge,
  initialize,
  notice,
  reconcile,
} from "./adapters/bank.js";

export async function processPurchases() {
  await Promise.allSettled([
    db.issueNext(grantPurchase),
    db.mailNext(async (o) => {
      const url = new URL(
        "/orders/" + o.id,
        process.env.BANK_PUBLIC_ORIGIN ?? process.env.COMMERCE_ORIGIN,
      );
      await sendTransactionalMail(
        o.email,
        "Покупка доступна",
        o.title + "\nОткрыть программу в своём кабинете: " + url.href,
      );
    }),
    (async () => {
      const a = await db.nextRecheck();
      if (!a) return;
      const r = await reconcile(a);
      if (r === "missing") {
        await db.recordMissing(a.id);
        return;
      }
      if (r && r.id === a.id)
        await db.record(a.id, a.connection, r.external, r.amount, r.status);
    })(),
  ]);
}
const fail = (status: number) =>
  Response.json(
    { error: status === 401 ? "sign_in_required" : "request_rejected" },
    { status },
  );
export async function handleCommerce(
  req: Request,
  resolveSource: (tag: string) => Promise<string | null>,
) {
  const path = new URL(req.url).pathname;
  const callback =
    path === "/billing/tbank/notification"
      ? "tbank"
      : path === "/integrations/payments/test"
        ? "test"
        : undefined;
  if (callback && req.method === "POST") {
    const method = callback;
    const r = notice(method, await req.text(), req.headers);
    if (!r) return fail(400);
    if (!(await db.record(r.id, method, r.external, r.amount, r.status))) {
      if (
        method !== "tbank" ||
        r.status !== "paid" ||
        !(await verifiedCharge(r)) ||
        !(await db.record(
          r.id,
          method,
          r.external,
          r.amount,
          r.status,
          undefined,
          true,
        ))
      )
        return fail(400);
    }
    return new Response("OK");
  }
  const route = path.slice("/api/v1/commerce/".length);
  if (req.method === "GET" && route === "offers")
    return Response.json({
      offers: await db.offers(),
      methods: enabledMethods(),
    });
  const account = await resolveAccount(req.headers);
  if (req.method === "GET" && route.startsWith("offers/")) {
    const offerId = route.slice(7);
    const offer = (await db.offers()).find((o) => o.id === offerId);
    if (!offer) return fail(404);
    const tag = new URL(req.url).searchParams.get("source");
    const source = tag && tag.length <= 64 ? await resolveSource(tag) : null;
    await recordVisit("offer.opened", {
      offer: offerId,
      linkSource: source,
      account: account?.accountId ?? null,
    });
    return Response.json({ offers: [offer], methods: enabledMethods() });
  }
  if (!account) return fail(401);
  if (route === "orders" && req.method === "GET") {
    const clubs = clubCommunityIds();
    const orders = await db.orders(account.accountId);
    return Response.json(
      orders.map((order) => ({
        ...order,
        club:
          order.issued &&
          order.parts.some((p) => p.kind === "community" && clubs.has(p.id)),
      })),
    );
  }
  if (route === "payments" && req.method === "GET")
    return account.role === "author"
      ? Response.json(await db.paymentFacts())
      : fail(403);
  if (req.method !== "POST") return fail(404);
  const body: unknown = await req.json();
  if (route === "offers") {
    if (account.role !== "author") return fail(403);
    const b = offerInput.safeParse(body);
    return b.success ? Response.json(await db.publishOffer(b.data)) : fail(400);
  }
  if (route === "orders") {
    const b = z.strictObject({ id: z.uuid(), offer: z.uuid() }).safeParse(body);
    if (!b.success) return fail(400);
    const order = await db.reserve(
      b.data.id,
      account.accountId,
      account.email,
      b.data.offer,
    );
    return order ? Response.json(order) : fail(404);
  }
  if (route === "attempts") {
    const b = z
      .strictObject({ order: z.uuid(), connection: methods })
      .safeParse(body);
    if (!b.success || !enabledMethods().includes(b.data.connection))
      return fail(400);
    const start = await db.startAttempt(
      b.data.order,
      account.accountId,
      b.data.connection,
    );
    if (!start) return fail(409);
    if (!start.fresh)
      return start.attempt.payment_url
        ? Response.json({ url: start.attempt.payment_url })
        : fail(409);
    const r = await initialize(start.attempt);
    if (
      !(await db.record(
        start.attempt.id,
        b.data.connection,
        r.external,
        start.attempt.amount,
        "pending",
        r.url,
      ))
    )
      return fail(409);
    return Response.json({ url: r.url });
  }
  return fail(404);
}

export async function purchaseHistory(account: string) {
  return (await db.orders(account))
    .filter((o) => o.paid)
    .map(({ id, title, amount, currency }) => ({
      id,
      title,
      amount,
      currency,
    }));
}

export function hasConfirmedPurchase(
  query: TransactionQuery,
  account: string,
  offer: string,
) {
  return db.readConfirmedPurchase(query, account, offer);
}
