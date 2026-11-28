// Isolated stand only. Serve the bank protocol inside the task's API container.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
const payments = new Map();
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
  const method = req.url.startsWith("/v2/") ? "tbank" : "test";
  if (method === "tbank") {
    const fields = { ...b, Password: process.env.TBANK_PASSWORD };
    delete fields.Token;
    const token = createHash("sha256")
      .update(
        Object.keys(fields)
          .sort()
          .filter((k) => typeof fields[k] !== "object")
          .map((k) => fields[k])
          .join(""),
      )
      .digest("hex");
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
  if (req.url === "/v2/Init" || req.url === "/test/create") {
    if (
      method === "tbank" &&
      (b.PayType !== "O" || b.DATA?.OperationInitiatorType !== "0")
    ) {
      res.writeHead(400).end();
      return;
    }
    const id = b.OrderId ?? b.id,
      amount = b.Amount ?? b.amount;
    if (method === "test" && amount === 36002) {
      res.writeHead(503).end();
      return;
    }
    const reference = String(++counters[method]);
    const url = "https://bank.example.test/form/" + id + "/" + reference;
    const fact = {
      TerminalKey: b.TerminalKey,
      Success: true,
      OrderId: id,
      PaymentId: reference,
      Status: amount === 36001 ? "CONFIRMED" : "NEW",
      Amount: amount,
    };
    payments.set(id, fact);
    if (amount === 36001) {
      res.writeHead(503).end();
      return;
    }
    reply(
      method === "tbank" ? { ...fact, PaymentURL: url } : { reference, url },
    );
    return;
  }
  if (req.url === "/v2/CheckOrder") {
    const fact = payments.get(b.OrderId);
    reply({
      TerminalKey: b.TerminalKey,
      Success: true,
      OrderId: b.OrderId,
      Payments: fact ? [fact] : [],
    });
    return;
  }
  if (req.url === "/v2/GetState") {
    reply(
      [...payments.values()].find(
        (p) => p.TerminalKey && p.PaymentId === b.PaymentId,
      ) ?? {},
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
            state: "pending",
          }
        : { id: b.id, state: "missing" },
    );
    return;
  }
  res.writeHead(404).end();
}).listen(9866);
