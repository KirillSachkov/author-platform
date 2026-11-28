import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

await test("a fresh compatible client discovers the tool but has no author connection", async () => {
  const directory = mkdtempSync(join(tmpdir(), "mcp-client-"));
  const client = new Client({ name: "synthetic-client", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: "./author-mcp",
        env: { XDG_CONFIG_HOME: directory },
      }),
    );
    assert.deepEqual(
      (await client.listTools()).tools.map((tool) => tool.name),
      ["author_context", "material_draft"],
    );
    const reply = await client.callTool({
      name: "author_context",
      arguments: {},
    });
    assert.equal(reply.isError, true);
    assert.deepEqual(reply.content, [
      { type: "text", text: "Подключение не настроено." },
    ]);
  } finally {
    await client.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
