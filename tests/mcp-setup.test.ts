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
      execFileSync("./author-mcp", ["setup", "ap-0000000000000029"], {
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

await test("private setup rejects a configuration directory in another checkout", () => {
  const directory = mkdtempSync(join(tmpdir(), "mcp-checkout-"));
  try {
    execFileSync("git", ["init", "-q", directory]);
    assert.throws(() =>
      execFileSync("./author-mcp", ["setup", "ap-0000000000000029"], {
        env: { ...process.env, XDG_CONFIG_HOME: directory },
        stdio: "pipe",
      }),
    );
    assert.throws(
      () => statSync(join(directory, "author-platform", "connection.json")),
      { code: "ENOENT" },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
