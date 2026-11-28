import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  authorContext,
  contextPath,
} from "../../packages/contracts/delegation.js";
import { readConnection, setup } from "./connection.js";

function failure(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}
async function context() {
  let connection;
  try {
    connection = readConnection();
  } catch {
    return failure("Подключение не настроено.");
  }
  try {
    const result = await fetch(new URL(contextPath, connection.origin), {
      headers: { Authorization: "Bearer " + connection.token },
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (result.status === 401 || result.status === 403)
      return failure("Доступ закрыт.");
    if (!result.ok) throw new Error();
    const view = authorContext.parse(await result.json());
    return {
      content: [{ type: "text" as const, text: JSON.stringify(view) }],
      structuredContent: view,
    };
  } catch {
    return failure("Стенд недоступен.");
  }
}

try {
  if (process.argv.length === 2) {
    const server = new McpServer({ name: "author-platform", version: "1.0.0" });
    server.registerTool(
      "author_context",
      {
        description:
          "Прочитать кабинет автора и состояние подключения рабочей среды.",
        inputSchema: z.strictObject({}),
        outputSchema: authorContext,
        annotations: { readOnlyHint: true },
      },
      context,
    );
    await server.connect(new StdioServerTransport());
  } else if (
    process.argv.length === 4 &&
    process.argv[2] === "setup" &&
    process.argv[3]
  ) {
    console.log(setup(process.argv[3]));
  } else throw new Error();
} catch {
  console.error("Проверь адрес стенда и приватную настройку подключения.");
  process.exitCode = 1;
}
