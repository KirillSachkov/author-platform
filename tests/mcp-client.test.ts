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
      [
        "author_context",
        "attachments",
        "material_draft",
        "programme",
        "support",
        "funnel",
        "club",
        "sales",
        "enrollment",
        "workshop",
        "analytics",
        "settings",
        "checks",
      ],
    );
    const attachment = await client.callTool({
      name: "material_draft",
      arguments: {
        command: {
          action: "append",
          materialId: "dc05de8a-cc35-41ff-a447-96abcaaef8d9",
          body: {
            kind: "file",
            text: "Рабочая тетрадь",
            assetId: "54503022-1dd4-45c1-ab1e-7bab223360c1",
          },
        },
      },
    });
    assert.deepEqual(attachment.content, [
      { type: "text", text: "Проверь подключение и доступность стенда." },
    ]);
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
