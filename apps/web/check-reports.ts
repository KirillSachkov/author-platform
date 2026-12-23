import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  report,
  storedReports,
  reportsPath,
  recordForm,
} from "../../packages/contracts/check-reports.js";
import { hasSameOrigin, readJsonBody } from "./auth-proxy.js";
import { closedPage, sendAdmin } from "./admin-shell.js";
import { escapeHtml } from "./html.js";
import { readFeatureChecks, type Scenario } from "./feature-check-registry.js";
// Isolated runs keep their own reports out of the stand registry.
const reportsEnabled =
  process.env.PLATFORM_VERIFICATION === "local" && !process.env.SCENARIO_CHILD;

function remote(headers: HeadersInit, body?: string) {
  return fetch(new URL(reportsPath, process.env.API_URL), {
    method: body ? "POST" : "GET",
    headers,
    body: body ?? null,
    signal: AbortSignal.timeout(6000),
    redirect: "error",
  });
}
export async function readReports(cookie: string) {
  const res = await remote({ cookie });
  if (!res.ok) throw Error("Reports unavailable");
  return storedReports.parse(await res.json());
}
export function reportForm(rows: Scenario[], revision: string) {
  return `<details class="card adm-after"><summary class="link">Записать результат проверки</summary><form method="post" class="adm-stack" action="${recordForm}">
  <input type="hidden" name="command" value="${randomUUID()}">
  <input type="hidden" name="revision" value="${revision}">
  <label class="field">Сценарий<select class="inp" name="issue" required><option value="">Выбери сценарий</option>${rows.map((row) => `<option value="${row.issue}">#${row.issue} · ${escapeHtml(row.title)}</option>`).join("")}</select></label>
  <label class="field">Вид проверки<select class="inp" name="channel" required><option value="">Выбери вид проверки</option><option value="automatic">Автотест</option><option value="browser">Браузер</option><option value="external">Проверка с сервисом</option><option value="owner">Личная приёмка владельцем</option></select></label>
  <label class="field">Ответы сервисов<select class="inp" name="provider"><option value="none">Без внешнего сервиса</option><option value="controlled">Управляемые</option><option value="external">Внешний сервис</option></select></label>
  <label class="field">Результат<select class="inp" name="result" required><option value="">Выбери результат</option><option value="passed">Проверено и принято</option><option value="failed">Нужны исправления</option></select></label>
  <label class="field">Ожидаемый результат<textarea class="inp" name="expected" maxlength="1000" required></textarea></label>
  <label class="field">Открытые проблемы и ограничения<textarea class="inp" name="problems" maxlength="1000" required></textarea></label>
  <label class="field">Следующий шаг<textarea class="inp" name="next" maxlength="1000" required></textarea></label>
  <label class="field">Фактический результат<textarea class="inp" name="actual" maxlength="1000" required></textarea></label>
  <label class="field">Имя отчёта или ссылка HTTPS<input class="inp" name="reference" maxlength="512" required></label>
  <button class="btn pri auto">Сохранить результат</button></form></details>`;
}

async function parseForm(req: IncomingMessage) {
  if (
    req.headers["content-type"]?.split(";")[0] !==
    "application/x-www-form-urlencoded"
  )
    return;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req.iterator({
    destroyOnReturn: false,
  }) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 65536) return;
    chunks.push(chunk);
  }
  const fields = new URLSearchParams(Buffer.concat(chunks).toString());
  return { ...Object.fromEntries(fields), issue: Number(fields.get("issue")) };
}
export async function serveReports(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("cache-control", "no-store");
  const form = req.url === recordForm;
  if (
    !reportsEnabled ||
    !(req.method === "POST" || (!form && req.method === "GET"))
  ) {
    res.writeHead(404).end();
    return;
  }
  if (form && req.headers.authorization !== undefined) {
    res.writeHead(403).end();
    return;
  }
  const authorization = !form && req.headers.authorization;
  if (!authorization && req.method === "POST" && !hasSameOrigin(req)) {
    res.writeHead(403).end();
    return;
  }
  const headers = new Headers(
    authorization ? { authorization } : { cookie: req.headers.cookie ?? "" },
  );
  let body: string | undefined, issue: number | undefined;
  if (req.method === "POST") {
    const json = form ? undefined : await readJsonBody(req, res, 32768);
    if (!form && !json) return;
    const parsed = report.safeParse(
      form ? await parseForm(req) : JSON.parse(json!),
    );
    if (
      !parsed.success ||
      !(await readFeatureChecks(undefined)).some(
        (item) => item.row.issue === parsed.data.issue,
      )
    ) {
      if (form)
        sendAdmin(
          res,
          400,
          closedPage(
            "Проверь данные",
            "Укажи результат, имя отчёта или ссылку HTTPS. Для проверки с сервисом выбери внешний ответ.",
          ),
        );
      else res.writeHead(400).end();
      return;
    }
    issue = parsed.data.issue;
    headers.set("content-type", "application/json");
    body = JSON.stringify(parsed.data);
  }
  const reply = await remote(headers, body);
  if (!form) {
    const answer = await reply.text();
    res
      .writeHead(reply.status, { "content-type": "application/json" })
      .end(answer);
    return;
  }
  if (!reply.ok) {
    sendAdmin(
      res,
      reply.status,
      closedPage(
        "Не удалось сохранить результат",
        "Проверь доступ и версию стенда.",
      ),
    );
    return;
  }
  res.writeHead(303, { location: "/author/verification#check-" + issue }).end();
}
