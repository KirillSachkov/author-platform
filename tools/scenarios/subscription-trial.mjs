import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import {
  processPurchases,
  processRenewal,
} from "../../dist/apps/server/modules/commerce/index.js";

// The child starts with no payment credentials. Install the loopback transport first.
async function bankFixture(listen) {
  const payments = new Map();
  let current, binding;
  const bank = { result: "CONFIRMED", charges: 0 };
  function sign(body) {
    const fields = { ...body, Password: process.env.TBANK_PASSWORD };
    delete fields.Token;
    return createHash("sha256")
      .update(
        Object.keys(fields)
          .sort()
          .filter((k) => typeof fields[k] !== "object")
          .map((k) => fields[k])
          .join(""),
      )
      .digest("hex");
  }
  process.env.TBANK_URL = await listen(
    createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const request = JSON.parse(Buffer.concat(chunks).toString());
      const { TerminalKey, OrderId, Amount, PaymentId } = request;
      if (
        TerminalKey !== process.env.TBANK_TERMINAL ||
        request.Token !== sign(request)
      )
        return res.writeHead(403).end();
      const reply = (body) =>
        res.end(JSON.stringify({ ...body, Token: sign(body) }));
      if (req.url === "/CheckOrder")
        return reply({
          Success: true,
          TerminalKey,
          OrderId,
          Payments: [...payments.values()].filter((p) => p.OrderId === OrderId),
        });
      if (req.url === "/Init") {
        current = {
          Success: true,
          ErrorCode: "0",
          TerminalKey,
          OrderId,
          Amount,
          PaymentId: String(1000 + payments.size),
          Status: "NEW",
        };
        payments.set(current.PaymentId, current);
        return reply({
          ...current,
          PaymentURL: "https://bank.example.test/form",
        });
      }
      const payment = payments.get(PaymentId);
      if (payment && req.url === "/GetState") return reply(payment);
      if (
        payment &&
        req.url === "/Charge" &&
        binding &&
        request.RebillId === binding
      ) {
        bank.charges++;
        payment.Status = bank.result;
        return reply(payment);
      }
      res.writeHead(404).end();
    }),
  );
  process.env.TBANK_TERMINAL = "synthetic113";
  process.env.TBANK_PASSWORD = randomBytes(32).toString("hex");
  process.env.COMMERCE_ORIGIN = "http://localhost";
  bank.bind = async () => {
    binding = current.PaymentId;
    current.RebillId = binding;
    current.Status = "CONFIRMED";
    const response = await fetch(
      process.env.API_URL + "/billing/tbank/notification",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...current, Token: sign(current) }),
      },
    );
    if (!response.ok) throw Error("Trial subscription unavailable");
  };
  bank.confirm = () => {
    current.Status = "CONFIRMED";
  };
  return bank;
}

export async function subscriptionTrial({
  db,
  author,
  cookie,
  listen,
  operation,
  amount,
  materialId,
}) {
  // Only the disposable scheduler sees calendar jumps. Keep worker leases on wall time.
  const { body } = (
    await db.query(
      "SELECT pg_get_viewdef('commerce_due_renewals'::regclass) AS body",
    )
  ).rows[0];
  if (!body.includes("now()")) throw Error("Missing scheduler clock");
  await db.query(
    "CREATE OR REPLACE VIEW commerce_due_renewals AS " +
      body.replace("now()", "access_term_now()"),
  );
  const bank = await bankFixture(listen);
  const offer = randomUUID(),
    order = randomUUID();
  const read = async (path) =>
    (await operation(path, undefined, cookie)).json();
  await operation(
    "commerce/tariffs",
    {
      id: offer,
      amount,
      months: 6,
      recurring: true,
      discount: { regularAmount: amount * 2, periods: 2 },
      notify: false,
    },
    author,
  );
  const [quote] = (await read("commerce/offers/" + offer)).offers;
  await operation("commerce/orders", { id: order, offer }, cookie);
  await operation(
    "commerce/attempts",
    {
      order,
      connection: "tbank",
      consent: {
        mode: "recurring-card",
        offer,
        amount: quote.nextAmount,
        nextDate: quote.nextDate,
      },
    },
    cookie,
  );
  await bank.bind();
  const subscription = () => read("commerce/subscription");
  async function state() {
    const sub = await subscription();
    const { expires } = await read("courses/club");
    const { instant, status } = (
      await db.query(
        "SELECT access_term_now() AS instant,a.status FROM commerce_attempts a JOIN commerce_orders o ON o.id=a.order_id ORDER BY o.created_at DESC LIMIT 1",
      )
    ).rows[0];
    const due = sub.state === "active" ? sub.next_due : null;
    const actions = ["month", "year"];
    if (due) {
      actions.push("renew", "decline", "pending", "cancel");
      if (sub.discounted_remaining === 1) actions.push("discount");
    } else if (expires) actions.push("boundary");
    return {
      now: instant.toISOString(),
      expires: expires ?? null,
      active: Boolean(expires),
      due,
      amount: sub.amount,
      remaining: sub.discounted_remaining,
      charges: bank.charges,
      payment: status,
      actions: sub.reconciling ? ["confirm"] : actions,
    };
  }
  async function move(to) {
    await db.query("UPDATE rehearsal_clock SET instant=$1", [to]);
  }
  async function change(action) {
    const sub = await subscription();
    if (action === "cancel")
      await operation("commerce/subscription/cancel", { id: sub.id }, cookie);
    else if (action === "confirm") {
      bank.confirm();
      await processPurchases();
    } else {
      const target =
        action === "year" || action === "month"
          ? (
              await db.query(
                "SELECT instant+make_interval(months=>$1) AS target FROM rehearsal_clock",
                [action === "year" ? 12 : 1],
              )
            ).rows[0].target
          : new Date(
              action === "boundary"
                ? (await read("courses/club")).expires
                : sub.next_due,
            );
      bank.result =
        action === "decline"
          ? "REJECTED"
          : action === "pending"
            ? "NEW"
            : "CONFIRMED";
      let due = sub.next_due;
      while (sub.state === "active" && due && new Date(due) <= target) {
        await move(due);
        const count = bank.charges;
        await processRenewal();
        if (bank.charges !== count + 1) throw Error("Expected one renewal");
        if (action === "pending") break;
        await processPurchases();
        const next = await subscription();
        if (next.state !== "active") break;
        if (new Date(next.next_due) <= new Date(due))
          throw Error("Renewal failed to advance");
        due = next.next_due;
      }
      await move(target);
    }
    return state();
  }
  process.on("message", async (action) => process.send(await change(action)));
  return { cookie, publicLesson: materialId, state: await state() };
}
