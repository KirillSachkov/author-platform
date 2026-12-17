import { guideCommand } from "../../packages/contracts/club-guides.js";
import {
  supportCommand,
  type SupportCommand,
} from "../../packages/contracts/support.js";
import { funnelCommand } from "../../packages/contracts/funnels.js";
import { programmeCommand } from "../../packages/contracts/programmes.js";
import { materialCommand } from "../../packages/contracts/materials.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { authorContext } from "../../packages/contracts/delegation.js";
import {
  readFromStand,
  draftFromStand,
  funnelFromStand,
  clubFromStand,
} from "./stand.js";
import { readConnection, setup, setupRemote } from "./connection.js";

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

async function runCommand(
  command:
    | z.infer<typeof programmeCommand>
    | z.infer<typeof materialCommand>
    | SupportCommand,
  operation: "programme" | "material" | "support",
) {
  try {
    const { project, token } = readConnection();
    const { status, view } = await draftFromStand(
      project,
      token,
      command,
      operation,
    );
    return {
      isError: status !== 200,
      content: [{ type: "text" as const, text: JSON.stringify(view) }],
      structuredContent: view,
    };
  } catch {
    return failure("Проверь подключение и доступность стенда.");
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
          "Список и поиск фрагментов с соседями, создание, предпросмотр и точечная правка блоков общего черновика. Для видеоблока video_start возвращает попытку и адрес Tus, video_status сверяет её с провайдером. video_annotations читает главы и дорожки выбранного блока. video_annotations_save сохраняет полный набор chapters (секунды и название) и tracks (язык и WebVTT) с recordingId и version из чтения. Пустой список снимает добавленные дорожки или главы. video_preview выдаёт сеанс предпросмотра. video_replace начинает замену по previous, При конкурирующей замене read возвращает variants; video_resolve выбирает recordingId с версией черновика. video_detach снимает блок по его текущей версии version, video_delete удаляет неиспользуемую запись по recordingId. fingerprint — SHA-256 конкатенации бинарных SHA-256 фрагментов по 4 МиБ. При конфликте прочитай варианты и сохрани решение с текущей версией.",
        inputSchema: z.strictObject({ command: materialCommand }),
      },
      ({ command }) => runCommand(command, "material"),
    );
    server.registerTool(
      "programme",
      {
        description:
          "Создать, прочитать, изменить или опубликовать программу и выбранные уроки. announce создаёт объявление для курса или клуба. Повторяй с прежним operationId. publish выводит его на главной. Для доставки через бот сначала передай notify=true в reviewAnnouncement. Покажи автору текст и адресатов. Только по разрешению автора передай approval с тем же объявлением и confirmed=true в announce. При publishLessons одного материала notifyReaders включает отдельное оповещение всех его получателей с учётом их текущих прав. Для открытого урока visibility.open=false закрывает опубликованную редакцию без выпуска правок черновика. При embed_privacy_unconfirmed повтори syncVideoPrivacy с materialId. live управляет эфирами курса и клуба: list, schedule, reschedule, announce, start и record. Перед изменением прочитай версию. Для announce и start укажи решение об отправке через бот.",
        inputSchema: z.strictObject({ command: programmeCommand }),
      },
      ({ command }) => runCommand(command, "programme"),
    );
    server.registerTool(
      "support",
      {
        description:
          "students ищет ученика по подтверждённой почте или ID, student открывает его карточку по accountId даже без заказа. grant, revoke и remind принимают accountId ученика или id заказа. Найти заказ по почте, номеру заказа, попытки, платежа или чека. Прочитать карточку ученика, основания, группы и историю. previewGrant показывает сроки и конфликты для offer, recipients (list, file или query и contact), startsAt, days (null для бессрочного права), reason и при продлении basis. По поручению передай те же данные в applyGrant с token и неизменным при повторе idempotencyKey. grant возвращает только ранее созданную квитанцию, revoke отзывает ручное основание, remind направляет письмо о подключении Telegram или напоминание по конкретной группе. Повторяй grant и remind с прежним idempotencyKey. preferences управляет личными уведомлениями о продажах и продлениях. Возврат и восстановление доступны поддержке.",
        inputSchema: z.strictObject({ command: supportCommand }),
      },
      ({ command }) => runCommand(command, "support"),
    );
    server.registerTool(
      "funnel",
      {
        description:
          "Управлять цепочками бота. Шаг с format=rich принимает невложенные парные теги b, i, u, s, code, pre, blockquote, spoiler, a с href в двойных кавычках (HTTPS). Для знака < используй &lt;. Без format текст буквальный. list показывает версии и источники. save сохраняет черновик, material.following перечисляет следующие уроки мини-курса. branch задаёт переход после сообщения по метке входа, открытию, доступу или покупке. preview проверяет граф. publish выпускает указанную редакцию. entry связывает новую метку с версией и возвращает ссылку бота. stop прекращает оставшиеся отправки версии. test отправляет только в подтверждённый Telegram автора, без ожидания. history и preview читают редакции. uploadMedia сохраняет файл. messages, compose и message управляют версиями рассылок и постов. trial отправляет только автору или в закрытый канал. review показывает точный план. Только по отдельному поручению владельца передай результат review в confirm с теми же id, expectedRevision, approval, уникальным operationId и confirmed=true. После потери ответа используй тот же operationId. cancelMessage останавливает отправку. Прямая команда broadcast отключена. status читает результат операции.",
        inputSchema: z.strictObject({ command: funnelCommand }),
      },
      async ({ command }) => {
        try {
          const { project, token } = readConnection();
          const { status, view } = await funnelFromStand(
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
    server.registerTool(
      "club",
      {
        description:
          "Управлять составом клуба, подборками и навигацией. list читает общие черновики и цели. create, save и publish принимают явные версии для изменения и публикации. include и archive меняют клубное право на выбранные курсы и материалы.",
        inputSchema: z.strictObject({ command: guideCommand }),
      },
      async ({ command }) => {
        try {
          const { project, token } = readConnection();
          const { status, view } = await clubFromStand(project, token, command);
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
  } else if (process.argv.length === 6 && process.argv[2] === "setup-remote") {
    console.log(
      await setupRemote(process.argv[3]!, process.argv[4]!, process.argv[5]!),
    );
  } else throw new Error();
} catch {
  console.error(
    "Проверь идентификатор стенда и приватную настройку подключения.",
  );
  process.exitCode = 1;
}
