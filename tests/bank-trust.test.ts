import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  bankDispatcher,
  bankRoot,
  trusting,
  type TrustedRequest,
} from "../apps/server/modules/commerce/adapters/bank-trust.js";

await test("the bank client carries the published root of the bank chain", () => {
  const root = new X509Certificate(bankRoot);
  assert.equal(
    root.fingerprint256,
    "D2:6D:2D:02:31:B7:C3:9F:92:CC:73:85:12:BA:54:10:35:19:E4:40:5D:68:B5:BD:70:3E:97:88:CA:8E:CF:31",
  );
  assert.ok(root.ca && root.verify(root.publicKey));
});

await test("a private root is trusted only where it is attached, with the host still checked", async () => {
  const directory = mkdtempSync(join(tmpdir(), "bank-trust-"));
  const key = join(directory, "key.pem");
  const cert = join(directory, "cert.pem");
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1"],
      ...["-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
      ...["-keyout", key, "-out", cert],
    ],
    { stdio: "ignore" },
  );
  const ca = readFileSync(cert, "utf8");
  const server = createServer({ key: readFileSync(key), cert: ca }, (_, r) =>
    r.end("ok"),
  );
  await new Promise<void>((ready) => server.listen(0, ready));
  const { port } = server.address() as AddressInfo;
  const dispatcher = trusting(ca);
  try {
    const page = "https://localhost:" + port;
    const trusted: TrustedRequest = { dispatcher };
    const bank: TrustedRequest = { dispatcher: bankDispatcher };
    assert.equal(await (await fetch(page, trusted)).text(), "ok");
    await assert.rejects(fetch(page));
    await assert.rejects(fetch(page, bank));
    await assert.rejects(fetch("https://127.0.0.1:" + port, trusted));
  } finally {
    await dispatcher.close();
    server.closeAllConnections();
    server.close();
    rmSync(directory, { recursive: true });
  }
});
