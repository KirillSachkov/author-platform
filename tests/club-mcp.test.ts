import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:http";
import { once } from "node:events";
import {
  readdirSync,
  statSync,
  chmodSync,
  symlinkSync,
  renameSync,
} from "node:fs";

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function download() {
  const home = mkdtempSync(join(tmpdir(), "club-client-"));
  const file = join(home, "club-mcp.mjs");
  const source = "dist/browser/club-mcp.mjs";
  copyFileSync(source, file);
  assert.equal(
    createHash("sha256").update(readFileSync(file)).digest("hex"),
    readFileSync(source + ".sha256", "utf8").trim(),
  );
  return { home, file };
}

await test("standalone member MCP advertises only library reads and fails closed before approval", async (t) => {
  const { home, file } = download();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const client = new Client({ name: "club-test", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [file, "serve", "https://club.example.test"],
      env: { HOME: home },
      cwd: home,
    }),
  );
  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "club_compare",
    "club_get",
    "club_inspect",
    "club_search",
  ]);
  assert.match(client.getInstructions() ?? "", /цель/);
  assert.match(client.getInstructions() ?? "", /разрешение на чтение проекта/);
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint));
  assert.ok(
    (await client.callTool({ name: "club_search", arguments: { query: "" } }))
      .isError,
  );
  assert.ok(
    (
      await client.callTool({
        name: "club",
        arguments: { command: { action: "bundles" } },
      })
    ).isError,
  );
});

const run = promisify(execFile);
const digest = (data: string) =>
  createHash("sha256").update(data).digest("hex");
await test("device approval binds private credentials to one origin and revoke invalidates running tools", async (t) => {
  const { home, file } = download();
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const secret = "clm_" + "a".repeat(43),
    device = "b".repeat(43);
  const calls: string[] = [];
  const files = [{ path: "notes.txt", sha256: digest("new") }];
  const snapshot = {
    id: "weekly",
    version: "2.0.0",
    components: [{ id: "notes", version: "2.0.0", files }],
  };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = req.url?.split("/").at(-1);
      const body = Buffer.concat(chunks).toString();
      calls.push(path + " " + body.replace(device, "[device]"));
      res.setHeader("Content-Type", "application/json");
      const expiresAt = new Date(Date.now() + 60000).toISOString();
      if (path === "device")
        res.end(
          JSON.stringify({ deviceCode: device, code: "004893", expiresAt }),
        );
      else if (path === "token" && body.includes(device))
        res.end(JSON.stringify({ accessToken: secret, expiresAt }));
      else if (
        req.headers.authorization !== "Bearer " + secret ||
        req.headers.cookie
      )
        res.writeHead(401).end();
      else if (path === "revoke") res.end('{"revoked":true}');
      else if (body.includes('"snapshot"')) res.end(JSON.stringify(snapshot));
      else res.end('{"bundles":[],"next":null}');
    });
  });
  server.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  const cli = (action: string, url: string, ...args: string[]) =>
    run(process.execPath, [file, action, url, ...args], {
      env: { HOME: home },
      timeout: 5000,
    });
  const result = await cli("connect", origin, "test-request");
  assert.ok(result.stdout.includes("004893"));
  assert.ok(
    !JSON.stringify(result).includes(secret) &&
      !JSON.stringify(result).includes(device),
  );
  const folder = join(home, ".club-library-mcp");
  const path = join(folder, digest(origin) + ".json");
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  await assert.rejects(cli("connect", origin, "test-request"));
  await assert.rejects(cli("revoke", origin + "/other"));
  const client = new Client({ name: "club-test", version: "1" });
  t.after(() => client.close());
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [file, "serve", origin],
      env: { HOME: home },
    }),
  );
  const search = () =>
    client.callTool({ name: "club_search", arguments: { query: "неделя" } });
  chmodSync(path, 0o644);
  assert.ok((await search()).isError);
  chmodSync(path, 0o600);
  renameSync(path, path + ".real");
  symlinkSync(path + ".real", path);
  assert.ok((await search()).isError);
  renameSync(path + ".real", path);
  assert.ok(!(await search()).isError);
  const previous = {
    id: "weekly",
    version: "1.0.0",
    components: [
      {
        id: "notes",
        version: "1.0.0",
        files: [
          { path: "notes.txt", sha256: digest("old") },
          { path: "private.txt", sha256: digest("hidden") },
        ],
      },
    ],
  };
  const input = {
    id: "weekly",
    version: "2.0.0",
    choice: { components: ["notes"] },
    previous,
  };
  for (const args of [
    { choice: input.choice },
    { filesApproved: true, choice: { optional: [] } },
    { filesApproved: true, choice: { components: [], whole: true } },
  ])
    assert.ok(
      (
        await client.callTool({
          name: "club_get",
          arguments: { id: input.id, version: input.version, ...args },
        })
      ).isError,
    );
  const compare = await client.callTool({
    name: "club_compare",
    arguments: input,
  });
  assert.ok(!compare.isError);
  const text = JSON.stringify(compare.content);
  assert.ok(text.includes("private.txt") && text.includes("notes.txt"));
  assert.ok(
    !calls.join("").includes("private.txt") &&
      !calls.join("").includes(digest("old")),
  );
  for (const path of ["../private.txt", "notes.txt"]) {
    const bad = structuredClone(input);
    bad.previous.components[0]!.files[1]!.path = path;
    const rejected = await client.callTool({
      name: "club_compare",
      arguments: bad,
    });
    assert.ok(rejected.isError);
  }
  await cli("revoke", origin);
  assert.deepEqual(readdirSync(folder), []);
  assert.ok((await search()).isError);
  assert.deepEqual(
    calls.map((x) => x.split(" ")[0]),
    ["device", "token", "read", "read", "revoke"],
  );
});
