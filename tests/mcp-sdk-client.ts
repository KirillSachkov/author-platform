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
    if (command.startsWith("{") || command.startsWith("funnel {")) {
      const funnel = command.startsWith("funnel ");
      console.log(
        JSON.stringify(
          await client.callTool({
            name: funnel ? "funnel" : "support",
            arguments: {
              command: JSON.parse(
                funnel ? command.slice(7) : command,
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
