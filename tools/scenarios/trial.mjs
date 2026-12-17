import { acceptedClub } from "./club-agreement.mjs";
import { createServer } from "node:http";
import { createHmac, randomUUID, randomBytes } from "node:crypto";
import { clubId } from "../../dist/packages/contracts/club-id.js";
import { isTrialProfile } from "../../dist/packages/contracts/verification-profiles.js";
import { processPurchases } from "../../dist/apps/server/modules/commerce/index.js";

// Only loaded by the supervised disposable runtime. No host bank, bot or mail configuration.
export async function beginTrial({
  db,
  login,
  listen,
  operation,
  preparePurchase,
  author,
  offer,
  materialId,
  standalone,
  clubOffer,
}) {
  const role = process.env.TRIAL_ROLE;
  if (!isTrialProfile(role) || process.env.SCENARIO_SITUATION !== "trial")
    throw Error("Unknown profile");
  const cookie = role === "guest" ? "" : await login(role + "@example.test");
  const account = cookie
    ? (await (await operation("account", undefined, cookie)).json()).accountId
    : null;
  // Only membership observations and commercial dates advance. Sessions, leases and OTPs keep real time.
  await db.query(`
    CREATE TABLE rehearsal_clock(instant timestamptz NOT NULL);
    INSERT INTO rehearsal_clock VALUES (date_trunc('second',now()));
    CREATE OR REPLACE FUNCTION access_term_now() RETURNS timestamptz
      LANGUAGE sql STABLE AS $$ SELECT instant FROM rehearsal_clock $$;
    CREATE OR REPLACE FUNCTION commerce_agreement_now() RETURNS timestamptz
      LANGUAGE sql STABLE AS $$ SELECT access_term_now() $$;
    ALTER TABLE commerce_purchases ALTER COLUMN paid_at SET DEFAULT access_term_now();
    ALTER TABLE commerce_payments ALTER COLUMN confirmed_at SET DEFAULT access_term_now();
    ALTER TABLE commerce_orders ALTER COLUMN created_at SET DEFAULT access_term_now();`);
  if (role === "subscriber") {
    const { subscriptionTrial } = await import("./subscription-trial.mjs");
    return subscriptionTrial({
      db,
      author,
      cookie,
      listen,
      operation,
      amount: clubOffer.amount,
      materialId,
    });
  }
  if (role === "recipient")
    await db.query(
      "INSERT INTO access_material_grants(account_id, material_id) VALUES ($1,$2)",
      [account, standalone.materialId],
    );
  if (role === "lifetime")
    await db.query(
      "INSERT INTO access_purchase_rights(purchase_id,account_id,kind,target_id) VALUES(gen_random_uuid(),$1,'club',$2)",
      [account, clubId],
    );
  if (role === "buyer" || role === "multiple")
    await preparePurchase(cookie, offer.id);
  const payments = new Map();
  let current;
  const bank = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer " + process.env.TEST_BANK_SECRET)
      return res.writeHead(403).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString());
    if (req.url === "/create") {
      current = {
        id: input.id,
        reference: randomUUID(),
        amount: input.amount,
        currency: "RUB",
        state: "pending",
      };
      payments.set(input.id, current);
      return res.end(
        JSON.stringify({
          reference: current.reference,
          url: "https://bank.example.test/form",
        }),
      );
    }
    const payment = payments.get(input.id);
    if (req.url === "/lookup" && payment)
      return res.end(JSON.stringify(payment));
    if (
      req.url === "/refund" &&
      payment?.state === "paid" &&
      payment.reference === input.reference
    ) {
      payment.state = "refunded";
      return res.end(
        JSON.stringify({
          id: input.id,
          reference: input.reference,
          amount: payment.amount,
          currency: "RUB",
          status: "confirmed",
        }),
      );
    }
    res.writeHead(404).end();
  });
  process.env.CLUB_SALES_AUTHORIZED = "1";
  process.env.TEST_BANK_URL = await listen(bank);
  process.env.TEST_BANK_SECRET = randomBytes(32).toString("hex");
  process.env.COMMERCE_ORIGIN = "http://localhost";

  async function notify(state) {
    current.state = state;
    const body = JSON.stringify(current);
    const result = await fetch(
      process.env.API_URL + "/integrations/payments/test",
      {
        method: "POST",
        headers: {
          "x-payment-signature": createHmac(
            "sha256",
            process.env.TEST_BANK_SECRET,
          )
            .update(body)
            .digest("hex"),
        },
        body,
      },
    );
    if (!result.ok) throw Error("Trial notice rejected");
    await processPurchases();
  }
  async function purchase(action) {
    const order = randomUUID();
    await operation(
      "commerce/orders",
      { id: order, offer: clubOffer.id },
      cookie,
    );
    await operation("commerce/attempts", {
      order, connection: "test", ...await acceptedClub(operation, cookie, order),
    }, cookie);
    if (action !== "pending")
      await notify(action === "pay" ? "paid" : "failed");
  }
  const clock = async () =>
    (await db.query("SELECT access_term_now() AS instant")).rows[0].instant;
  const club = async () =>
    cookie ? (await operation("courses/club", undefined, cookie)).json() : {};
  const advance = async (months) =>
    db.query(
      "UPDATE rehearsal_clock SET instant=instant+make_interval(months=>$1)",
      [months],
    );
  let amount = clubOffer.amount;
  if (["member", "former", "multiple"].includes(role)) await purchase("pay");
  if (role === "former") await advance(12);
  if (role === "declined") await purchase("decline");
  async function state() {
    const { lifetime, expires } = await club();
    const actions = ["month", "year"];
    if (expires) actions.push("boundary");
    if (account && !lifetime) {
      if (current?.state === "pending") actions.push("confirm");
      else {
        actions.push("pay", "decline", "pending");
        if (amount === clubOffer.amount) actions.push("discount");
        if (current?.state === "paid") actions.push("refund");
      }
    }
    return {
      now: (await clock()).toISOString(),
      expires: expires ?? null,
      active: Boolean(lifetime || expires),
      amount,
      payment: current?.state ?? "none",
      actions,
    };
  }
  async function change(action) {
    switch (action) {
      case "month":
        await advance(1);
        break;
      case "year":
        await advance(12);
        break;
      case "boundary":
        await db.query("UPDATE rehearsal_clock SET instant=$1", [
          (await club()).expires,
        ]);
        break;
      case "discount":
        // Change just the synthetic next offer. Previously paid orders keep their snapshot.
        amount = 12000;
        await db.query("UPDATE commerce_offers SET amount=$1 WHERE id=$2", [
          amount,
          clubOffer.id,
        ]);
        break;
      case "pending":
      case "decline":
      case "pay":
        await purchase(action);
        break;
      case "confirm":
        await notify("paid");
        break;
      case "refund": {
        const result = await (
          await operation(
            "support",
            {
              action: "refund",
              connection: "test",
              external_id: current.reference,
            },
            author,
          )
        ).json();
        if (result.status !== "confirmed")
          throw Error("Trial refund unavailable");
        break;
      }
      default:
        throw Error("Unexpected control");
    }
    return state();
  }
  process.on("message", async (action) => process.send(await change(action)));
  return { cookie, publicLesson: materialId, state: await state() };
}
