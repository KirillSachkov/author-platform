import { materialCommand } from "../../packages/contracts/materials.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { authorContext } from "../../packages/contracts/delegation.js";
import { readFromStand, draftFromStand } from "./stand.js";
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
    const result = await readFromStand(connection.project, connection.token);
    if (result.status !== 200) return failure("Доступ закрыт.");
    const view = result.view;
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
    server.registerTool(
      "material_draft",
      {
        description:
          "Список и поиск фрагментов с соседями, создание, предпросмотр и точечная правка блоков общего черновика. Для видеоблока video_start возвращает попытку и адрес Tus, video_status сверяет её с провайдером. fingerprint — SHA-256 конкатенации бинарных SHA-256 фрагментов по 4 МиБ. При конфликте прочитай варианты и сохрани решение с текущей версией.",
        inputSchema: z.strictObject({ command: materialCommand }),
      },
      async ({ command }) => {
        try {
          const { project, token } = readConnection();
          const { status, view } = await draftFromStand(
            project,
            token,
            command,
          );
          return {
            isError: status !== 200,
            content: [{ type: "text" as const, text: JSON.stringify(view) }],
            structuredContent: view,
          };
        } catch {
          return failure("Проверь подключение и доступность стенда.");
        }
      },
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
  console.error(
    "Проверь идентификатор стенда и приватную настройку подключения.",
  );
  process.exitCode = 1;
}
