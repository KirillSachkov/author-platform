import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

await test("one private installation shows only the registration fingerprint", () => {
  const directory = mkdtempSync(join(tmpdir(), "mcp-setup-"));
  try {
    const env = { ...process.env, XDG_CONFIG_HOME: directory };
    const setup = () =>
      execFileSync("./author-mcp", ["setup", "http://127.0.0.1:1234"], {
        env,
        encoding: "utf8",
      }).trim();
    const fingerprint = setup();
    const path = join(directory, "author-platform", "connection.json");
    const { token } = JSON.parse(readFileSync(path, "utf8")) as {
      token: string;
    };
    assert.equal(token.length, 43);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(fingerprint, createHash("sha256").update(token).digest("hex"));
    assert.equal(setup(), fingerprint);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
