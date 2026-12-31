import { supportCommand } from "../../packages/contracts/support.js";
import { authorFunnelCommand } from "../../packages/contracts/funnels.js";
import {
  attachmentCommand,
  authorMaterialCommand as materialCommand,
  authorProgrammeCommand as programmeCommand,
  authorGuideCommand as guideCommand,
  analyticsCommand,
  checksCommand,
  enrollmentCommand,
  salesCommand,
  settingsCommand,
  type AuthorCall,
} from "../../packages/contracts/author-api.js";
import { environment } from "../../packages/contracts/author-connections.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { authorContext } from "../../packages/contracts/delegation.js";
import { invokeFromStand } from "./stand.js";
import { invokeRemote } from "./remote.js";
import {
  readConnection,
  readRemote,
  setup,
  setupRemote,
} from "./connection.js";

function failure(text: string) {
  return { isError: true, content: [{ type: "text" as const, text }] };
}
async function run(call: AuthorCall, profile: string | undefined) {
  let connection;
  try {
    connection = profile ? readRemote(profile) : readConnection();
  } catch {
    return failure(
      call.tool === "author_context"
        ? "Подключение не настроено."
        : profile
          ? "Проверь настройку выбранной установки."
          : "Проверь подключение и доступность стенда.",
    );
  }
  try {
    const result =
      "origin" in connection
        ? await invokeRemote(connection, call)
        : await invokeFromStand(connection.project, connection.token, call);
    if (call.tool === "author_context" && result.status !== 200)
      return failure("Доступ закрыт.");
    return {
      isError: result.status !== 200,
      content: [{ type: "text" as const, text: JSON.stringify(result.view) }],
      structuredContent: result.view,
    };
  } catch {
    return failure(
      "Проверь подключение и доступность установки. Если команда меняла данные, сначала сверь сохранённый результат.",
    );
  }
}
try {
  if (
    process.argv.length === 2 ||
    (process.argv.length === 4 && process.argv[2] === "serve")
  ) {
    const profile =
      process.argv.length === 2
        ? undefined
        : environment.parse(process.argv[3]);
    const server = new McpServer({ name: "author-platform", version: "1.0.0" });
    server.registerTool(
      "author_context",
      {
        description:
          "Прочитать кабинет автора и состояние подключения выбранной установки.",
        inputSchema: z.strictObject({}),
        outputSchema: authorContext,
        annotations: { readOnlyHint: true },
      },
      () => run({ tool: "author_context" }, profile),
    );
    server.registerTool(
      "attachments",
      {
        description:
          "Прочитать файл из черновика материала (material, materialId, assetId) или сообщения (message, assetId) через тот же доступ, что в кабинете. Поле data содержит Base64. Запрашивай следующую часть с offset из nextOffset, пока значение не станет null. Сверь SHA-256 собранного файла с sha256.",
        inputSchema: z.strictObject({ command: attachmentCommand }),
        annotations: { readOnlyHint: true },
      },
      ({ command }) => run({ tool: "attachments", command }, profile),
    );
    server.registerTool(
      "material_draft",
      {
        description:
          "library показывает доступ и сведения о выпущенных материалах. Список и поиск фрагментов с соседями, создание, предпросмотр и точечная правка блоков общего черновика. Для закрытой ссылки найди компонент в club.components и передай блок clubComponent с bundleId, componentId и text. Его и пояснение увидят только участники клуба. Изменение и снятие как у resource. Найди карточку в club.resources. Блок resource принимает resourceId опубликованной карточки и text с пояснением для читателей. append с afterVideoId вставляет его под видео этого материала. Порядок блоков меняет move, пояснение и карточку – edit, размещение снимает removeResource с blockId и version. У одного блока image можно указать cover=true для карточки без повтора в уроке. Для видеоблока video_start возвращает попытку и адрес Tus, video_status сверяет её с провайдером. video_annotations читает главы и дорожки выбранного блока. video_annotations_save сохраняет полный набор chapters (секунды и название) и tracks (язык и WebVTT) с recordingId и version из чтения. Пустой список снимает добавленные дорожки или главы. video_preview выдаёт сеанс предпросмотра. video_replace начинает замену по previous, При конкурирующей замене read возвращает variants; video_resolve выбирает recordingId с версией черновика. video_detach снимает блок по его текущей версии version, video_delete удаляет неиспользуемую запись по recordingId. fingerprint – SHA-256 конкатенации бинарных SHA-256 фрагментов по 4 МиБ. При конфликте прочитай варианты и сохрани решение с текущей версией.",
        inputSchema: z.strictObject({ command: materialCommand }),
      },
      ({ command }) => run({ tool: "material_draft", command }, profile),
    );
    server.registerTool(
      "programme",
      {
        description:
          "published показывает опубликованные версии. Создать, прочитать, изменить или опубликовать программу и выбранные уроки. announce создаёт объявление для курса или клуба. Повторяй с прежним operationId. publish закрепляет его на главной, pinAnnouncement с id и pinned закрепляет снова или открепляет. Для доставки через бот сначала передай notify=true в reviewAnnouncement. Покажи автору текст и адресатов. Только по разрешению автора передай approval с тем же объявлением и confirmed=true в announce. В publishLessons для открытого материала с ресурсами после явного согласия на показ гостям передай showResourcesToGuests=true у урока. Читатели получат только прикреплённые опубликованные карточки со всеми будущими публикациями. При publishLessons одного материала notifyReaders включает отдельное оповещение всех его получателей с учётом их текущих прав. Для открытого урока visibility.open=false закрывает опубликованную редакцию без выпуска правок черновика. При embed_privacy_unconfirmed повтори syncVideoPrivacy с materialId. live управляет эфирами курса и клуба: list, schedule, reschedule, announce, start и record. Перед изменением прочитай версию. Для announce и start укажи решение об отправке через бот.",
        inputSchema: z.strictObject({ command: programmeCommand }),
      },
      ({ command }) => run({ tool: "programme", command }, profile),
    );
    server.registerTool(
      "support",
      {
        description:
          "students ищет ученика по подтверждённой почте или ID, student открывает его карточку по accountId даже без заказа. grant, revoke и remind принимают accountId ученика или id заказа. Найти заказ по почте, номеру заказа, попытки, платежа или чека. Прочитать карточку ученика, основания, группы и историю. previewGrant показывает сроки и конфликты для offer, recipients (list, file или query и contact), startsAt, days (null для бессрочного права), reason и при продлении basis. По поручению передай те же данные в applyGrant с token и неизменным при повторе idempotencyKey. grant возвращает только ранее созданную квитанцию, revoke отзывает ручное основание, remind направляет письмо о подключении Telegram или напоминание по конкретной группе. Повторяй grant и remind с прежним idempotencyKey. preferences управляет личными уведомлениями о продажах и продлениях. Возврат и восстановление доступны поддержке.",
        inputSchema: z.strictObject({ command: supportCommand }),
      },
      ({ command }) => run({ tool: "support", command }, profile),
    );
    server.registerTool(
      "funnel",
      {
        description:
          "Управлять цепочками бота. Шаг с format=rich принимает невложенные парные теги b, i, u, s, code, pre, blockquote, spoiler, a с href в двойных кавычках (HTTPS). Для знака < используй &lt;. Без format текст буквальный. list показывает версии и источники. save сохраняет черновик, material.following перечисляет следующие уроки мини-курса. branch задаёт переход после сообщения по метке входа, открытию, доступу или покупке. preview проверяет граф. publish выпускает указанную редакцию. entry связывает новую метку с версией и возвращает ссылку бота. stop прекращает оставшиеся отправки версии. test отправляет только в подтверждённый Telegram автора, без ожидания. history и preview читают редакции. uploadMedia сохраняет файл. messages, compose и message управляют версиями рассылок и постов. trial отправляет только автору или в закрытый канал. review показывает точный план. Только по отдельному поручению владельца передай результат review в confirm с теми же id, expectedRevision, approval, уникальным operationId и confirmed=true. После потери ответа используй тот же operationId. cancelMessage останавливает отправку. Прямая команда broadcast отключена. status читает результат операции.",
        inputSchema: z.strictObject({ command: authorFunnelCommand }),
      },
      ({ command }) => run({ tool: "funnel", command }, profile),
    );
    server.registerTool(
      "club",
      {
        description:
          "Управлять составом клуба, подборками, навигацией и ресурсами. components показывает опубликованные компоненты для уроков. bundles перечисляет версии закрытой библиотеки. uploadBundle проверяет и сохраняет неизменяемую редакцию до 512 КиБ. previewBundle читает её целиком. По явному поручению publishBundle переключает на выбранную редакцию, hideBundle снимает действующую. Передай expectedRevision из просмотра. resources читает карточки, Для типа Шаблон укажи в example полный пример до 16000 знаков, url необязателен. saveResource сохраняет черновик (для правки передай current), publishResource публикует, hideResource снимает с публикации по id и version. list читает общие черновики и цели. contents показывает состав клуба с категориями и доступом. create, save и publish принимают явные версии для изменения и публикации. include и archive меняют клубное право на выбранные курсы и материалы.",
        inputSchema: z.strictObject({ command: guideCommand }),
      },
      ({ command }) => run({ tool: "club", command }, profile),
    );
    server.registerTool(
      "sales",
      {
        description:
          "Читать и изменять предложения, видимость сроков, набор в клуб, условия покупки и продажи курсов. Сначала сверь действующую редакцию. Публикуй тариф, меняй продажи или отправляй уведомления только по отдельному поручению. payments читает подтверждённые платежи. createPersonalLink создаёт личную ссылку на клуб, курс или набор с любой ценой: по ней можно купить и при закрытом наборе или остановленной продаже курса, в каталоге её нет. Готовый адрес – в url. Без recipient ссылку можно переслать, купит первый оплативший: скажи об этом автору. recipient_unknown – бот не знает такого имени, recipient_ambiguous – оно подходит нескольким: попроси номер. personalLinks показывает состояние и покупателей: если purchases больше limit, скажи автору, что лишнюю оплату можно вернуть. disablePersonalLink запрещает новые оплаты. Окнами продаж и листом ожидания управляет enrollment.",
        inputSchema: z.strictObject({ command: salesCommand }),
      },
      ({ command }) => run({ tool: "sales", command }, profile),
    );
    server.registerTool(
      "enrollment",
      {
        description:
          "Набор в клуб: окна продаж, лист ожидания и сообщения о продажах. Начни с state: там revision, часовой пояс, режим сейчас и следующая перемена, окна, их сообщения и payment. Если payment.authorized=false, оплату запретил владелец на сервере: передай автору payment.explanation, окно её не откроет. Время пиши местное (2030-03-10T12:00) или со смещением. Каждая перемена требует revision из state; после stale_revision прочитай state снова. Та же команда с preview=true проверяет перемену и показывает состояние после неё, но ничего не сохраняет: revision и id нового окна из такого ответа не используй. open открывает продажи сейчас: без endsAt бессрочно, с endsAt окном до срока, с window начинает раньше запланированное. close закрывает сейчас, mode – waitlist или closed. schedule планирует окно, earlyAt даёт ранний доступ тем, кто уже в листе, after – режим после конца. change продлевает, переносит или меняет окно, cancel отменяет будущее, disableWindows снимает все окна и оставляет один режим (open – просто держать продажи открытыми). setTimeZone, setInvitation – часовой пояс автора и приглашение в боте. link даёт ссылку бота с меткой источника. people показывает людей листа, statistics – ждали, получили, открыли предложение, купили. Сообщения окна: saveMessages сохраняет весь набор (when от early, start или end в минутах, до начала – отрицательные; в тексте {start}, {end}, {early}; button без offer и url ведёт в клуб), testMessages шлёт только автору, reviewMessages показывает точные тексты, время, число получателей каждого (recipients) и тех, кому не уйдёт. Только по отдельному поручению владельца передай token из review в confirmMessages с confirmed=true. Перенос окна переносит подтверждённые сообщения, cancelMessages останавливает неотправленные.",
        inputSchema: z.strictObject({ command: enrollmentCommand }),
      },
      ({ command }) => run({ tool: "enrollment", command }, profile),
    );
    server.registerTool(
      "analytics",
      {
        description:
          "Читать ленту событий по курсору, историю контакта и отчёт по источникам, заказам и группам. overview, bot, source, people, person, learning, club и sales отдают те же сводки, что страницы кабинета: люди бота с именами и @username, шаги воронок, участники, обучение, клуб и выручка.",
        inputSchema: z.strictObject({ command: analyticsCommand }),
      },
      ({ command }) => run({ tool: "analytics", command }, profile),
    );
    server.registerTool(
      "settings",
      {
        description:
          "Прочитать права и идентификатор этого подключения, историю операций и объявления. reminder меняет личное напоминание автора о конкретном эфире. disconnect отзывает только своё подключение по точному connectionId. Выдавать права может только владелец из кабинета.",
        inputSchema: z.strictObject({ command: settingsCommand }),
      },
      ({ command }) => run({ tool: "settings", command }, profile),
    );
    server.registerTool(
      "checks",
      {
        description:
          "Сверить состояние сервисов, посмотреть или записать технический отчёт проверки. Не отмечай приёмку владельца.",
        inputSchema: z.strictObject({ command: checksCommand }),
      },
      ({ command }) => run({ tool: "checks", command }, profile),
    );
    await server.connect(new StdioServerTransport());
  } else if (
    process.argv.length === 4 &&
    process.argv[2] === "setup" &&
    process.argv[3]
  ) {
    console.log(setup(process.argv[3]));
  } else if (
    process.argv.length === 6 &&
    (process.argv[2] === "setup-remote" || process.argv[2] === "rotate-remote")
  ) {
    console.log(
      await setupRemote(
        process.argv[3]!,
        process.argv[4]!,
        process.argv[5]!,
        process.argv[2] === "rotate-remote",
      ),
    );
  } else throw new Error();
} catch {
  console.error(
    "Проверь идентификатор стенда и приватную настройку подключения.",
  );
  process.exitCode = 1;
}
