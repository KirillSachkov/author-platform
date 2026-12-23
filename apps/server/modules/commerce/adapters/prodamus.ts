import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import type { Result } from "./payment-event.js";
import { receiptDestination, type FiscalOrder } from "../receipt.js";

export const minimumPayformAmount = 10000;
const config = z.object({
  domain: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}\.payform\.ru$/),
  secret: z.string().trim().min(1),
  sys: z.string().trim().min(1),
});
export function payform() {
  return config.safeParse({
    domain: process.env.PRODAMUS_DOMAIN,
    secret: process.env.PRODAMUS_SECRET,
    sys: process.env.PRODAMUS_SYS,
  }).data;
}
export function checkoutOrigin() {
  const origin = process.env.BANK_PUBLIC_ORIGIN ?? process.env.COMMERCE_ORIGIN;
  if (!origin || !URL.canParse(origin)) return;
  const url = new URL(origin);
  if (url.protocol === "https:" && !url.username && !url.password)
    return url.origin;
  return;
}

// Payform signs nested string values, with sorted object keys and escaped slashes.
function sign(data: object, secret: string) {
  const raw = JSON.stringify(data, (_key, value: unknown): unknown => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    }
    return value;
  }).replaceAll("/", "\\/");
  return createHmac("sha256", secret).update(raw).digest("hex");
}

export async function payformLink(
  a: FiscalOrder & {
    id: string;
    order_id: string;
    terminal?: string | null;
    method: string;
  },
) {
  const profile = payform();
  const origin = checkoutOrigin();
  if (
    !profile ||
    !origin ||
    a.terminal !== profile.domain ||
    a.method !== "foreign-card" ||
    a.amount < minimumPayformAmount
  )
    throw new Error("Payform unavailable");
  const contact = receiptDestination(a);
  const item = {
    name: a.title,
    price: (a.amount / 100).toFixed(2),
    quantity: "1",
  };
  const fields = {
    do: "link",
    sys: profile.sys,
    order_id: a.id,
    currency: "rub",
    payments_limit: "1",
    available_payment_method_groups: "world_payments",
    ...(contact.includes("@")
      ? { customer_email: contact }
      : { customer_phone: contact }),
    urlNotification: origin + "/integrations/payments/prodamus",
    urlSuccess: origin + "/orders/" + a.order_id + "?return=payment",
    urlReturn: origin + "/orders/" + a.order_id,
  };
  const body = new URLSearchParams(fields);
  for (const [key, value] of Object.entries(item))
    body.set("products[0][" + key + "]", value);
  body.set("signature", sign({ ...fields, products: [item] }, profile.secret));
  const response = await fetch("https://" + profile.domain + "/", {
    method: "POST",
    body,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Payform rejected link");
  const url = new URL((await response.text()).trim());
  if (
    !["https://payform.ru", "https://" + profile.domain].includes(url.origin) ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.pathname === "/" && !url.search)
  )
    throw new Error("Invalid Payform link");
  // The provider assigns order_id only when it notifies us of payment.
  return { external: null, url: url.href };
}

type FormTree = { [key: string]: string | FormTree };
function unpack(entries: Iterable<[string, FormDataEntryValue]>) {
  const root: FormTree = Object.create(null) as FormTree;
  for (const [key, value] of entries) {
    if (typeof value !== "string" || !/^[\w-]+(?:\[[\w-]+\]){0,6}$/.test(key))
      throw new Error("Invalid field");
    const path = key.replaceAll("]", "").split("[");
    const leaf = path.pop()!;
    let node = root;
    for (const name of path) {
      const child = (node[name] ??= Object.create(null) as FormTree);
      if (typeof child === "string") throw new Error("Invalid structure");
      node = child;
    }
    if (Object.hasOwn(node, leaf)) throw new Error("Duplicate field");
    node[leaf] = value;
  }
  function nested(t: FormTree): unknown {
    const keys = Object.keys(t);
    const entries = keys.map((k) => {
      const v = t[k]!;
      return [k, typeof v === "string" ? v : nested(v)] as const;
    });
    return keys.every((k, i) => k === String(i))
      ? entries.map(([, v]) => v)
      : Object.fromEntries(entries);
  }
  return z.record(z.string(), z.unknown()).parse(nested(root));
}
const confirmation = z.object({
  order_id: z.string().regex(/^[1-9]\d{0,29}$/),
  order_num: z.uuid(),
  currency: z.enum(["rub", "RUB"]),
  sum: z.string().regex(/^\d{1,8}(?:\.\d{1,2})?$/),
  payment_status: z.literal("success"),
  demo_mode: z.literal("0").optional(),
  domain: z.string(),
  sys: z.string(),
});
export async function payformNotice(
  request: Request,
): Promise<Result | undefined> {
  try {
    return confirm(await request.formData(), request.headers);
  } catch {
    return;
  }
}
function confirm(entries: FormData, headers: Headers): Result | undefined {
  const profile = payform();
  const signature = headers.get("sign")?.toLowerCase();
  if (!profile || !signature || !/^[a-f0-9]{64}$/.test(signature)) return;
  const fields = unpack(entries);
  if (
    !timingSafeEqual(
      Buffer.from(signature),
      Buffer.from(sign(fields, profile.secret)),
    )
  )
    return;
  const parsed = confirmation.safeParse(fields).data;
  if (!parsed || parsed.domain !== profile.domain || parsed.sys !== profile.sys)
    return;
  const [rub, kop = ""] = parsed.sum.split(".");
  const amount = Number(rub) * 100 + Number(kop.padEnd(2, "0"));
  if (amount <= 0 || amount > 2147483647) return;
  return {
    id: parsed.order_num,
    external: parsed.order_id,
    status: "paid",
    amount,
  };
}
