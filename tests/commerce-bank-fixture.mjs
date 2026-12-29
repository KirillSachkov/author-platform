// Isolated stand only. Serve the bank protocol inside the task's API container.
import { bankSignature } from "../tools/scenarios/bank-signature.mjs";
import { existsSync, appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createHash } from "node:crypto";

function fiscalDestination(order, action, receipt) {
  if (!receipt) return;
  const field = receipt.Email ? "Email" : "Phone";
  const digest = createHash("sha256").update(receipt[field]).digest("hex");
  appendFileSync(
    "/tmp/fiscal-destinations.jsonl",
    JSON.stringify({ order, action, field, digest }) + "\n",
  );
}
const payments = new Map();
const bindings = new Map();
const initiators = new Map();
function observe(id, action) {
  appendFileSync(
    "/tmp/renewal-" + id + ".jsonl",
    JSON.stringify(action) + "\n",
  );
}
const requests = new Map();
const base = Date.now();
const counters = { tbank: base, test: base };
createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const b = JSON.parse(Buffer.concat(chunks).toString() || "{}");
  if (req.url === "/ready") {
    res.end("ready");
    return;
  }
  if (req.url === "/v2/Init" || req.url === "/v2/Charge") {
    appendFileSync(
      "/tmp/bank-submissions.jsonl",
      JSON.stringify({
        path: req.url,
        order: b.OrderId,
        payment: b.PaymentId,
        initiator: b.DATA?.OperationInitiatorType,
      }) + "\n",
    );
  }
  const method = req.url.startsWith("/v2/") ? "tbank" : "test";
  if (method === "tbank") {
    const token = bankSignature(b);
    if (b.Token !== token || b.TerminalKey !== process.env.TBANK_TERMINAL) {
      res.writeHead(403).end();
      return;
    }
  } else if (
    req.headers.authorization !==
    "Bearer " + process.env.TEST_BANK_SECRET
  ) {
    res.writeHead(403).end();
    return;
  }
  const reply = (obj) => res.end(JSON.stringify(obj));
  const isFiscalized = process.env.TBANK_RECEIPT_TAXATION;
  const validReceipt = (input, amount) => {
    const item = input?.Items?.[0];
    return (
      !isFiscalized ||
      (input?.Taxation === process.env.TBANK_RECEIPT_TAXATION &&
        ((typeof input.Email === "string" &&
          input.Email.endsWith("@example.test") &&
          input.Phone === undefined) ||
          (typeof input.Phone === "string" &&
            /^\+120255501\d\d$/.test(input.Phone) &&
            input.Email === undefined)) &&
        Array.isArray(input.Items) &&
        input.Items.length === 1 &&
        item.Price === amount &&
        item.Quantity === 1 &&
        item.Amount === amount &&
        item.Tax === process.env.TBANK_RECEIPT_TAX &&
        item.PaymentMethod === "full_payment" &&
        item.PaymentObject === "service" &&
        item.Name?.length > 0)
    );
  };
  if (req.url === "/v2/Init" || req.url === "/test/create") {
    if (
      method === "tbank" &&
      (b.PayType !== "O" ||
        !(
          b.DATA?.OperationInitiatorType === "0" ||
          (b.DATA?.OperationInitiatorType === "1" &&
            b.CustomerKey &&
            b.Recurrent === "Y") ||
          (b.DATA?.OperationInitiatorType === "R" && !b.Recurrent)
        ) ||
        !validReceipt(b.Receipt, b.Amount))
    ) {
      res.writeHead(400).end();
      return;
    }
    const id = b.OrderId ?? b.id,
      amount = b.Amount ?? b.amount;
    if (method === "tbank") fiscalDestination(id, "Init", b.Receipt);
    if (method === "test" && amount === 36002) {
      res.writeHead(503).end();
      return;
    }
    if (amount === 41020 && !existsSync("/tmp/accept-parent-init")) {
      observe(id, { action: "init_rejected", amount });
      res.writeHead(503).end();
      return;
    }
    const lost = [41053, 41054].includes(amount) && method === "test";
    const reference = lost
      ? "lost-" + id
      : existsSync("/tmp/collision-" + id)
        ? readFileSync("/tmp/collision-" + id, "utf8").trim()
        : String(++counters[method]);
    const url = "https://bank.example.test/form/" + id + "/" + reference;
    const fact = {
      TerminalKey: b.TerminalKey,
      Success: true,
      OrderId: id,
      PaymentId: reference,
      Status: [36001, 36003].includes(amount) ? "CONFIRMED" : "NEW",
      Amount: amount,
    };
    payments.set(id, fact);
    if (lost) {
      fact.Status = amount === 41053 ? "REJECTED" : "CONFIRMED";
      res.writeHead(503).end();
      return;
    }
    if (method === "tbank") {
      const type = b.DATA.OperationInitiatorType;
      initiators.set(reference, type);
      if (type === "1" && amount === 41061) {
        fact.Status = "CONFIRMED";
        bindings.set(b.CustomerKey, {
          CardId: "6141",
          Status: "A",
          RebillId: reference,
          Pan: "555555******6141",
        });
      }
      if (type !== "0") observe(id, { action: "init", type, amount });
      if (type === "R" && amount === 41037) {
        fact.Status = "REJECTED";
        const sibling = { ...fact, PaymentId: String(++counters.tbank) };
        payments.set(sibling.PaymentId, sibling);
        res.writeHead(503).end();
        return;
      }
      if (type === "R" && [41003, 41021].includes(amount)) {
        res.writeHead(503).end();
        return;
      }
      if (type === "R" && amount === 41005)
        while (!existsSync("/tmp/release-" + id) && !res.destroyed)
          await new Promise((resolve) => setTimeout(resolve, 30));
    }
    if (method === "tbank" && [36001, 36003].includes(amount))
      payments.set(reference, {
        ...fact,
        PaymentId: String(++counters[method]),
      });
    if (amount === 41047 && initiators.get(reference) === "1") {
      fact.Status = "CONFIRMED";
      const sibling = {
        ...fact,
        PaymentId: "declined-" + id,
        Status: "REJECTED",
      };
      payments.set(sibling.PaymentId, sibling);
      res.writeHead(503).end();
      return;
    }
    if (amount === 36001 || amount === 41026) {
      res.writeHead(503).end();
      return;
    }
    reply(
      method === "tbank" ? { ...fact, PaymentURL: url } : { reference, url },
    );
    return;
  }
  if (req.url === "/v2/Charge") {
    const fact = [...payments.values()].find(
      (p) => p.TerminalKey && p.PaymentId === b.PaymentId,
    );
    if (
      !fact ||
      initiators.get(b.PaymentId) !== "R" ||
      initiators.get(String(b.RebillId)) !== "1"
    ) {
      res.writeHead(400).end();
      return;
    }
    observe(fact.OrderId, {
      action: "charge",
      binding: String(b.RebillId),
      amount: fact.Amount,
    });
    if (fact.Amount === 41039) {
      reply(fact);
      return;
    }
    if (fact.Amount === 41030) {
      fact.Status = "REFUNDED";
      reply(fact);
      return;
    }
    if (fact.Amount === 41032) {
      const sibling = {
        ...fact,
        PaymentId: String(++counters.tbank),
        Status: "CONFIRMED",
      };
      payments.set(sibling.PaymentId, sibling);
      res.writeHead(503).end();
      return;
    }
    if (fact.Amount === 41004 || fact.Amount === 41006) {
      res.writeHead(503).end();
      return;
    }
    fact.Status = fact.Amount === 41002 ? "REJECTED" : "CONFIRMED";
    reply(fact);
    return;
  }
  if (req.url === "/v2/CheckOrder") {
    const fact = payments.get(b.OrderId);
    if (!fact && existsSync("/tmp/watch-missing-" + b.OrderId))
      observe(b.OrderId, { action: "missing" });
    if (fact && existsSync("/tmp/sibling-" + b.OrderId)) {
      const [Status, order] = readFileSync("/tmp/sibling-" + b.OrderId, "utf8")
        .trim()
        .split(" ");
      if (existsSync("/tmp/reject-" + b.OrderId)) fact.Status = "REJECTED";
      const sibling = { ...fact, PaymentId: "other-" + b.OrderId, Status };
      if (existsSync("/tmp/third-" + b.OrderId)) {
        const third = {
          ...fact,
          PaymentId: "third-" + b.OrderId,
          Status: "CONFIRMED",
        };
        payments.set(third.PaymentId, third);
        reply({
          OrderId: b.OrderId,
          TerminalKey: b.TerminalKey,
          Success: true,
          Payments: [fact, sibling, third],
        });
        return;
      }
      payments.set(sibling.PaymentId, sibling);
      reply({
        OrderId: b.OrderId,
        TerminalKey: b.TerminalKey,
        Success: true,
        Payments: order === "first" ? [sibling, fact] : [fact, sibling],
      });
      return;
    }
    if (
      existsSync("/tmp/stale-" + b.OrderId) &&
      !existsSync("/tmp/lookup-" + b.OrderId)
    ) {
      const sibling = {
        OrderId: b.OrderId,
        TerminalKey: b.TerminalKey,
        PaymentId: "failed-" + b.OrderId,
        Amount: 41040,
        Success: true,
        Status: "CONFIRMED",
      };
      payments.set(sibling.PaymentId, sibling);
      reply({
        OrderId: b.OrderId,
        TerminalKey: b.TerminalKey,
        Success: true,
        Payments: [sibling],
      });
      return;
    }
    if (fact?.Amount === 41008) fact.Status = "REJECTED";
    if (
      fact &&
      [41024, 41034].includes(fact.Amount) &&
      existsSync("/tmp/expire-" + b.OrderId)
    )
      fact.Status = "DEADLINE_EXPIRED";
    if (fact?.Amount === 41048) fact.Status = "REFUNDED";
    if (fact?.Amount === 41007 && initiators.get(fact.PaymentId) === "1") {
      res.writeHead(503).end();
      return;
    }
    if (fact?.Amount === 41022 && !existsSync("/tmp/binding-" + fact.OrderId)) {
      const sibling = {
        ...fact,
        PaymentId: fact.PaymentId + "2",
        Status: "REJECTED",
      };
      payments.set(sibling.PaymentId, sibling);
    }
    if (
      fact?.Amount === 41005 &&
      initiators.get(fact.PaymentId) === "R" &&
      !existsSync("/tmp/release-" + b.OrderId)
    ) {
      res.writeHead(503).end();
      return;
    }
    if (fact?.Amount === 36004 && !existsSync("/tmp/list-" + fact.PaymentId)) {
      res.writeHead(503).end();
      return;
    }
    reply({
      TerminalKey: b.TerminalKey,
      Success: true,
      OrderId: b.OrderId,
      Payments: fact
        ? [...payments.values()].filter(
            (p) =>
              p.OrderId === b.OrderId &&
              p.TerminalKey &&
              !p.PaymentId.startsWith("failed-") &&
              (p.Amount !== 36003 ||
                p === fact ||
                existsSync("/tmp/discover-" + fact.PaymentId)),
          )
        : [],
    });
    return;
  }
  if (req.url === "/v2/GetCardList") {
    const card = bindings.get(b.CustomerKey);
    reply(card ? [card] : []);
    return;
  }
  if (req.url === "/v2/GetState") {
    if (
      String(b.PaymentId).startsWith("other-") &&
      !payments.has(b.PaymentId)
    ) {
      const id = b.PaymentId.slice(6),
        original = payments.get(id);
      if (original && existsSync("/tmp/sibling-" + id))
        payments.set(b.PaymentId, { ...original, PaymentId: b.PaymentId });
    }
    const matched = [...payments.values()].find(
      (p) => p.TerminalKey && p.PaymentId === b.PaymentId,
    );
    if (
      matched?.PaymentId.startsWith("failed-") ||
      (matched?.PaymentId.startsWith("other-") &&
        existsSync("/tmp/barrier-" + matched.OrderId))
    ) {
      appendFileSync("/tmp/lookup-" + matched.OrderId, "started");
      while (
        !existsSync("/tmp/finish-lookup-" + matched.OrderId) &&
        !res.destroyed
      )
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (
      matched?.PaymentId.startsWith("other-") &&
      existsSync("/tmp/sibling-" + matched.OrderId)
    ) {
      if (existsSync("/tmp/timeout-" + matched.OrderId)) {
        res.writeHead(503).end();
        return;
      }
      matched.Status = readFileSync("/tmp/sibling-" + matched.OrderId, "utf8")
        .trim()
        .split(" ")[0];
    }
    if (
      (matched?.Amount === 41021 &&
        initiators.get(matched.PaymentId) === "R") ||
      (matched?.Amount === 41022 &&
        payments.get(matched.OrderId) === matched &&
        !existsSync("/tmp/binding-" + matched.OrderId))
    ) {
      res.writeHead(503).end();
      return;
    }
    if (
      matched &&
      [41012, 41035].includes(matched.Amount) &&
      initiators.get(matched.PaymentId) === "R"
    ) {
      if (existsSync("/tmp/expire-" + matched.OrderId))
        matched.Status = "DEADLINE_EXPIRED";
      if (matched.Amount === 41012)
        observe(matched.OrderId, { action: "state", status: matched.Status });
    }
    if (
      matched &&
      payments.get(matched.OrderId) === matched &&
      existsSync("/tmp/binding-" + matched.OrderId)
    ) {
      const fields = {
        ...matched,
        Status: "CONFIRMED",
        RebillId: matched.PaymentId,
      };
      const Token = bankSignature(fields);
      reply({ ...fields, Token });
      return;
    }
    // A test decides what became of the form: "AUTH_FAIL", "DEADLINE_EXPIRED".
    if (matched && existsSync("/tmp/state-" + matched.OrderId))
      matched.Status = readFileSync(
        "/tmp/state-" + matched.OrderId,
        "utf8",
      ).trim();
    if (matched && existsSync("/tmp/resolve-" + matched.OrderId))
      matched.Status = "CONFIRMED";
    else if (matched?.Amount === 41055) {
      matched.Status = "AUTHORIZING";
      observe(matched.OrderId, { action: "state", status: matched.Status });
    }
    const reversed = [...payments.values()].find(
      (p) => p.PaymentId === b.PaymentId && p.Amount === 36004,
    );
    if (reversed) {
      reply({ ...reversed, Status: "REVERSED", Amount: 0 });
      return;
    }
    const extra = [...payments.values()].find(
      (p) => p.PaymentId === b.PaymentId && p.Amount === 36003,
    );
    if (
      extra &&
      payments.get(extra.OrderId) !== extra &&
      !existsSync("/tmp/confirm-" + payments.get(extra.OrderId).PaymentId)
    ) {
      res.writeHead(503).end();
      return;
    }
    reply(
      [...payments.values()].find(
        (p) => p.TerminalKey && p.PaymentId === b.PaymentId,
      ) ?? {},
    );
    return;
  }
  if (req.url === "/v2/Cancel" || req.url === "/test/refund") {
    const reference = b.PaymentId ?? b.reference;
    const amount = b.Amount ?? b.amount;
    const requestId = b.ExternalRequestId ?? b.requestId;
    const payment =
      method === "test"
        ? payments.get(b.id)
        : [...payments.values()].find(
            (p) => p.TerminalKey && p.PaymentId === reference,
          );
    // Nobody has paid this form, so the bank closes it. A test may hold the answer,
    // or let the card through a moment before it: then the money goes back.
    if (
      method === "tbank" &&
      amount === undefined &&
      ["NEW", "FORM_SHOWED", "AUTH_FAIL"].includes(payment?.Status)
    ) {
      observe(payment.OrderId, { action: "cancel" });
      if (existsSync("/tmp/keep-" + payment.OrderId)) {
        res.writeHead(503).end();
        return;
      }
      payment.Status = existsSync("/tmp/late-" + payment.OrderId)
        ? readFileSync("/tmp/late-" + payment.OrderId, "utf8").trim()
        : "CANCELED";
      reply({
        ...payment,
        ErrorCode: "0",
        OriginalAmount: payment.Amount,
        NewAmount: 0,
      });
      return;
    }
    const previous = requests.get(payment?.OrderId);
    if (
      !payment ||
      payment.Amount !== amount ||
      payment.PaymentId !== reference ||
      !/^[a-f0-9-]{36}$/.test(requestId) ||
      (previous && previous !== requestId) ||
      (method === "tbank" && !validReceipt(b.Receipt, amount))
    ) {
      res.writeHead(400).end();
      return;
    }
    if (method === "tbank")
      fiscalDestination(payment.OrderId, "Cancel", b.Receipt);
    requests.set(payment.OrderId, requestId);
    if (!previous && amount === 37004) {
      res.writeHead(503).end();
      return;
    }
    payment.Status = "REFUNDED";
    if (!previous && amount === 37003) {
      res.writeHead(503).end();
      return;
    }
    reply(
      method === "tbank"
        ? {
            ...payment,
            ErrorCode: "0",
            OriginalAmount: amount,
            NewAmount: 0,
          }
        : { id: b.id, reference, amount, currency: "RUB", status: "confirmed" },
    );
    return;
  }
  if (req.url === "/test/lookup") {
    const p = payments.get(b.id);
    reply(
      p
        ? {
            id: b.id,
            reference: p.PaymentId,
            amount: p.Amount,
            currency: "RUB",
            state:
              p.Status === "REFUNDED"
                ? "refunded"
                : p.Status === "REJECTED"
                  ? "failed"
                  : "pending",
          }
        : { id: b.id, state: "missing" },
    );
    return;
  }
  res.writeHead(404).end();
}).listen(9866);
