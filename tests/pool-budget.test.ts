import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { guarded, poolSettings } from "../packages/runtime/pool.js";

const modules = "apps/server/modules";
const sources = readdirSync(modules, { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".ts"))
  .map((path) => ({ path, text: readFileSync(join(modules, path), "utf8") }));

await test("the pools of one process fit into PostgreSQL together", () => {
  let total = 0;
  for (const { path, text } of sources) {
    const pools = text.match(/new Pool\(/g)?.length ?? 0;
    const sized = [
      ...text.matchAll(
        /guarded\(\s*new Pool\(\s*(?:\{\s*\.\.\.)?poolSettings\((\d+)/g,
      ),
    ];
    assert.equal(sized.length, pools, path + " has a pool without a limit");
    for (const [, max] of sized) total += Number(max);
  }
  // PostgreSQL accepts 100. The worker, a backup and the operator need the rest.
  assert.ok(total > 0 && total <= 82, `${total} connections`);
});

await test("a request waits for a connection for a limited time", () => {
  assert.equal(poolSettings(3).max, 3);
  assert.ok(poolSettings(3).connectionTimeoutMillis > 0);
});

await test("a lost connection does not end the process, idle or inside a transaction", (t) => {
  const log = t.mock.method(console, "error", () => undefined);
  const pool = guarded(new EventEmitter());
  const client = new EventEmitter();
  pool.emit("connect", client);
  // An emitter without a listener throws here, as it does in the process.
  pool.emit("error", new Error("terminating connection"));
  client.emit("error", new Error("terminating connection"));
  assert.equal(log.mock.callCount(), 2);
});
