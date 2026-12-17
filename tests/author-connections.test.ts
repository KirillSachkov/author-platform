import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { handleDelegation } from "../apps/server/modules/delegation/index.js";
import {
  endpointPath,
  profilesPath,
  invokePath,
  profileChange,
} from "../packages/contracts/author-connections.js";

await test("profiles are off by default and authority cannot register itself", async () => {
  const get = (path: string, headers?: Headers) =>
    handleDelegation(
      new Request("https://author.example.test" + path, {
        headers: headers ?? new Headers(),
      }),
    );
  const headers = new Headers({ authorization: "Bearer " + "a".repeat(43) });
  assert.equal((await get(endpointPath)).status, 404);
  assert.equal((await get(profilesPath)).status, 401);
  assert.equal((await get(profilesPath, headers)).status, 403);
  assert.equal((await get(invokePath, headers)).status, 404);
  const fields = {
    action: "register",
    fingerprint: "a".repeat(64),
    installation: randomUUID(),
    environment: "test",
  };
  assert.equal(
    profileChange.safeParse({ ...fields, grants: ["read"] }).success,
    false,
  );
  const owner = { ...fields, accountId: "synthetic" };
  assert.equal(
    profileChange.safeParse({ ...owner, grants: ["read"] }).success,
    true,
  );
  for (const grants of [undefined, [], ["send", "send"], ["admin"]]) {
    assert.equal(profileChange.safeParse({ ...owner, grants }).success, false);
  }
});
await test("remote credentials are private, stable, segregated by environment and bound to the exact HTTPS installation", () => {
  const home = mkdtempSync(join(tmpdir(), "author-test-"));
  const project = randomUUID();
  const setup = (env: string, origin: string, id = project) =>
    spawnSync("./author-mcp", ["setup-remote", env, origin, id], {
      encoding: "utf8",
      env: { ...process.env, XDG_CONFIG_HOME: home },
    });
  try {
    for (const value of [
      "http://author.example.test",
      "https://login@author.example.test",
      "https://author.example.test/a",
      "https://author.example.test?other",
      "https://author.example.test/#x",
    ]) {
      assert.notEqual(setup("test", value).status, 0);
    }
    const origin = "https://author.example.test";
    const first = setup("test", origin);
    const other = setup("live", origin);
    assert.equal(first.status, 0);
    assert.equal(other.status, 0);
    assert.match(first.stdout.trim(), /^[a-f0-9]{64}$/);
    assert.notEqual(first.stdout, other.stdout);
    assert.equal(setup("test", origin).stdout, first.stdout);
    assert.notEqual(setup("test", origin, randomUUID()).status, 0);
    assert.notEqual(setup("test", "https://other.example.test").status, 0);
    const rotate = (environment: string, id: string) =>
      spawnSync("./author-mcp", ["rotate-remote", environment, origin, id], {
        encoding: "utf8",
        env: { ...process.env, XDG_CONFIG_HOME: home },
      });
    assert.notEqual(rotate("test", randomUUID()).status, 0);
    assert.equal(setup("test", origin).stdout, first.stdout);
    const rotated = rotate("test", project);
    assert.equal(rotated.status, 0);
    assert.notEqual(rotated.stdout, first.stdout);
    assert.equal(setup("test", origin).stdout, rotated.stdout);
    assert.equal(setup("live", origin).stdout, other.stdout);
    const dir = join(home, "author-platform");
    assert.equal(readdirSync(dir).length, 2);
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      assert.equal(statSync(path).mode & 0o777, 0o600);
      const secret = (
        JSON.parse(readFileSync(path, "utf8")) as { token: string }
      ).token;
      assert.ok(secret.length >= 43);
      assert.ok(
        ![first, other, rotated].some((item) =>
          (item.stdout + item.stderr).includes(secret),
        ),
      );
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
