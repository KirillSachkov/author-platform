import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "verification-typescript", version: "1" });
const directory = process.env.XDG_CONFIG_HOME;
if (!directory) throw new Error("Private test directory required");
try {
  await client.connect(
    new StdioClientTransport({
      command: "./author-mcp",
      env: { XDG_CONFIG_HOME: directory },
    }),
  );
  const commands = createInterface({ input: process.stdin });
  for await (const command of commands) {
    if (
      command.startsWith("{") ||
      command.startsWith("funnel {") ||
      command.startsWith("material_draft {") ||
      command.startsWith("club {") ||
      command.startsWith("programme {")
    ) {
      const tool = command.startsWith("{") ? "support" : command.split(" ")[0]!;
      console.log(
        JSON.stringify(
          await client.callTool({
            name: tool,
            arguments: {
              command: JSON.parse(
                command.slice(command.indexOf("{")),
              ) as Record<string, unknown>,
            },
          }),
        ),
      );
      continue;
    }
    if (command !== "read" && command !== "funnels") break;
    console.log(
      JSON.stringify(
        await client.callTool(
          command === "read"
            ? { name: "author_context", arguments: {} }
            : { name: "funnel", arguments: { command: { action: "list" } } },
        ),
      ),
    );
  }
} finally {
  await client.close();
}
