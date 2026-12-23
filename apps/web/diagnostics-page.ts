import type { IncomingMessage, ServerResponse } from "node:http";
import {
  diagnostics,
  diagnosticsPath,
  services,
} from "../../packages/contracts/diagnostics.js";
import {
  adminHead,
  adminShell,
  adminTitle,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
import { escapeHtml as h } from "./html.js";

function time(value: string | null) {
  return value
    ? new Date(value).toLocaleString("ru-RU", { timeZone: "UTC" }) + " UTC"
    : "Нет данных";
}

export async function serveDiagnostics(
  req: IncomingMessage,
  res: ServerResponse,
) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "GET") {
    res.writeHead(405).end();
    return;
  }
  const screen = req.url === "/author/diagnostics";
  const headers = new Headers({ cookie: req.headers.cookie ?? "" });
  if (!screen && req.headers.authorization)
    headers.set("authorization", req.headers.authorization);
  const reply = await fetch(new URL(diagnosticsPath, process.env.API_URL), {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!screen) {
    const answer = await reply.text();
    res
      .writeHead(reply.status, { "Content-Type": "application/json" })
      .end(answer);
    return;
  }
  if (!reply.ok) {
    sendClosed(res, [401, 403].includes(reply.status) ? reply.status : 503);
    return;
  }
  const { revision, state, report } = diagnostics.parse(await reply.json());
  const row = (name: string, value: string) =>
    `<div class="row diagnostic-row"><span class="rt">${h(name)}</span><strong>${h(value)}</strong></div>`;
  const summary =
    state === "missing"
      ? "Нет отчёта. Проверь подключение мониторинга."
      : state === "stale"
        ? "Отчёт устарел. Проверь версию и время последнего запуска."
        : "Последняя проверка";
  const body = report
    ? `<p class="rts">${time(report.checkedAt)} · ${report.revision.slice(0, 12)}</p><p class="rts">Проверены процессы и внутренние очереди. Доступность внешних сервисов проверяют отдельно. Режим Telegram – ${report.botMode === "controlled" ? "управляемый бот" : report.botMode === "external" ? "внешний бот" : "нет данных"}.</p><div class="rows">${Object.entries(
        report.checks,
      )
        .map(([key, ok]) =>
          row(
            services[key as keyof typeof services],
            ok === null ? "Нет данных" : ok ? "В норме" : "Сбой",
          ),
        )
        .join("")}</div>
  ${adminTitle("Восстановление")}<div class="rows">${row("Запись в свежей копии", time(report.recordedAt))}${row("Суточные копии", report.dailyCopies + " из 30")}${row("Изолированная проверка", time(report.restoredAt))}${row("Восстановленная запись", time(report.restoredRecord))}${row("Потеря изменений при проверке", report.lossSeconds === null ? "Нет данных" : report.lossSeconds + " с из 900 с")}${row("Оповещения в Telegram", { idle: "Нет отправок", confirmed: "Приняты", pending: "Нет подтверждения" }[report.telegram])}</div>`
    : "";
  sendAdmin(
    res,
    200,
    adminShell({
      title: "Диагностика",
      active: "settings",
      narrow: true,
      body: `<a class="link adm-back" href="/author/settings">Настройки</a>${adminHead("Диагностика")}<p class="rts">Версия ${revision.slice(0, 12)}</p>${adminTitle(summary)}${body}`,
    }),
  );
}
