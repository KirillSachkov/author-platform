import type { IncomingMessage, ServerResponse } from "node:http";
import {
  adminHead,
  adminShell,
  adminTitle,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
import { readAuthorAccess } from "./auth-proxy.js";
import { workIcon } from "./graphics.js";
import {
  forRevision,
  reference,
  readFeatureChecks,
  revisionSchema,
} from "./feature-check-registry.js";
import type { Scenario } from "./feature-check-registry.js";
import { readReports, reportForm } from "./check-reports.js";
import { escapeHtml } from "./html.js";

export const verificationRoute = "/author/verification";
export const verificationEnabled =
  process.env.PLATFORM_VERIFICATION === "local";

import {
  scenarioControl,
  situations,
} from "../../packages/contracts/scenarios.js";

function launchMenu() {
  const today = new Date().toISOString().slice(0, 10);
  const cards = Object.entries(situations).map(
    ([key, row]) =>
      `<article><h3 class="rtt">${row.title}</h3><p class="rts">${row.role} · ${row.initial}</p><p class="rts">${row.steps}</p><form method="post" action="${scenarioControl}/start/${key}">${key.startsWith("migration") ? `<label class="field">Общая дата перехода (UTC)<input type="date" name="cutover" min="2020-01-01" required value="${today}"></label>` : ""}<button class="btn sm pri">Начать</button></form></article>`,
  );
  return `<section>${adminTitle("Готовые ситуации", `<a class="link" href="${scenarioControl}">Открыть незаконченный прогон</a>`)}<div class="g2 adm-checks">${cards.join("")}</div></section>`;
}

const statuses = {
  planned: "Запланировано",
  "in-progress": "В работе",
  available: "Доступно для проверки",
  passed: "Проверено",
  failed: "Проверка не прошла",
};
const providers = {
  none: "Без внешнего сервиса",
  controlled: "Управляемый тестовый ответ",
  external: "Внешний сервис",
};
const decisions = {
  accepted: "Принято владельцем",
  "changes-requested": "Владелец запросил изменения",
};

const tones: Record<string, string> = {
  passed: "ok",
  failed: "err",
  available: "gold",
  "in-progress": "draft",
  planned: "line",
};

function renderTarget(row: Scenario) {
  const value = escapeHtml(row.target.value);
  if (row.target.kind === "route" && row.status === "available") {
    return `<a class="link" href="${value}"><code>${value}</code></a>`;
  }
  const label = { route: "Маршрут", command: "Команда", mcp: "Действие MCP" }[
    row.target.kind
  ];
  return `<strong>${label}</strong> <code>${value}</code>`;
}

function renderReference(reference: Scenario["evidence"][number]["reference"]) {
  const safe = escapeHtml(reference.value);
  return reference.kind === "link"
    ? `<a class="link" href="${safe}">${safe}</a>`
    : safe;
}

function channel(entry: Scenario["evidence"][number]) {
  return (
    entry.channel ?? (entry.provider === "external" ? "external" : "automatic")
  );
}
const channels = {
  automatic: "Автотест",
  browser: "Браузер",
  external: "Проверка с сервисом",
};
function renderObservations(
  entry: Scenario["ownerAcceptance"][number] | Scenario["evidence"][number],
) {
  return [
    ["Ожидалось", entry.expected],
    ["Фактически", entry.actual],
    ["Проблемы и ограничения", entry.problems],
    ["Следующий шаг", entry.next],
  ]
    .map(([label, value]) =>
      value ? `<p><strong>${label}</strong> ${escapeHtml(value)}</p>` : "",
    )
    .join("");
}
function renderEvidence(entry: Scenario["evidence"][number]) {
  return `<li><strong>${channels[channel(entry)]} · ${statuses[entry.result]} · ${providers[entry.provider]}</strong>
  ${renderObservations(entry)}
  <p><time>${entry.date}</time> · <code>${entry.revision}</code> · ${renderReference(entry.reference)}</p></li>`;
}

function renderAcceptance(entry: Scenario["ownerAcceptance"][number]) {
  return `<li>${decisions[entry.result]} ${renderObservations(entry)} · <time>${entry.date}</time> ·
  <code>${entry.revision}</code> · ${renderReference(entry.reference)}</li>`;
}

export function renderScenario(
  row: Scenario,
  unreadable: boolean,
  revision: string,
) {
  const technical = forRevision(row.evidence, revision);
  const owner = forRevision(row.ownerAcceptance, revision);
  const latestByProvider = new Map(
    technical.current
      .toReversed()
      .map((entry) => [channel(entry) + ":" + entry.provider, entry]),
  );

  let status: keyof typeof statuses = row.status;
  if (row.status === "available" && !unreadable && technical.current.length) {
    status = [...latestByProvider.values()].some(
      (entry) => entry?.result === "failed",
    )
      ? "failed"
      : "passed";
  }

  return `<article id="check-${row.issue}">
<header><h2 class="h2">${escapeHtml(row.title)}</h2><a class="link" href="https://github.com/KirillSachkov/author-platform/issues/${row.issue}">#${row.issue}</a>
<span class="badge ${tones[status]}" data-status="${status}">${statuses[status]}</span></header>
<p><strong>Роль</strong> ${escapeHtml(row.role)}</p>
<p>${renderTarget(row)}</p>
<ol>${row.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>
<p><strong>Ожидаемый результат</strong> ${escapeHtml(row.expected)}</p>
<h3 class="rtt">Техническая проверка</h3>
${Object.entries(channels)
  .map(([key, title]) => {
    const current = [...latestByProvider.values()].filter(
      (item) => channel(item) === key,
    );
    return `<p>${title} · ${current.length ? (current.some((item) => item.result === "failed") ? "Проверка не прошла" : "Проверено") : "Нет результата для этой версии"}</p>`;
  })
  .join("")}
${unreadable ? '<p class="adm-err">Не удалось прочитать локальное доказательство.</p>' : ""}
${technical.current.length ? `<ul>${technical.current.map(renderEvidence).join("")}</ul>` : "<p>Для этой ревизии доказательств пока нет.</p>"}
${technical.historical.length ? `<details><summary class="link">${technical.current.length ? "Проверки прежних сборок" : "Нужна повторная проверка · прежние сборки"}</summary><ul>${technical.historical.map(renderEvidence).join("")}</ul></details>` : ""}
<h3 class="rtt">Личная приёмка</h3>
${owner.current.length ? `<ul>${owner.current.map(renderAcceptance).join("")}</ul>` : "<p>Личная приёмка ожидается.</p>"}
${owner.historical.length ? `<details><summary class="link">Отметки владельца для прежних сборок</summary><ul>${owner.historical.map(renderAcceptance).join("")}</ul></details>` : ""}
</article>`;
}

export async function serveFeatureChecks(
  req: IncomingMessage,
  res: ServerResponse,
) {
  const access = await readAuthorAccess(req.headers.cookie);
  if (access !== 200) {
    sendClosed(res, access, "Эта страница доступна автору.");
    return;
  }
  let status = 200;
  let content: string;
  try {
    const revision = revisionSchema.parse(process.env.REVISION);
    const scenarios = await readFeatureChecks(
      process.env.PLATFORM_VERIFICATION_EVIDENCE,
    );
    const reports = await readReports(req.headers.cookie ?? "").catch(
      () => null,
    );
    for (const entry of reports ?? []) {
      const row = scenarios.find((item) => item.row.issue === entry.issue)?.row;
      if (!row) continue;
      const base = {
        date: entry.date,
        revision: entry.revision,
        reference: reference.parse(entry.reference),
        actual: entry.actual,
        expected: entry.expected,
        problems: entry.problems,
        next: entry.next,
      };
      if (entry.channel === "owner")
        row.ownerAcceptance.push({
          ...base,
          result: entry.result === "passed" ? "accepted" : "changes-requested",
        });
      else
        row.evidence.push({
          ...base,
          result: entry.result,
          channel: entry.channel,
          provider: entry.provider,
        });
    }
    content = `<a class="btn pri auto" href="/author/profiles">Открыть проверочные профили</a>
    ${
      reports
        ? reportForm(
            scenarios.map((item) => item.row),
            revision,
          )
        : '<p class="adm-err">Записи проверок со стенда временно недоступны.</p>'
    }
    <p class="rts">Ревизия стенда <code>${revision}</code></p>
    ${process.env.STAND_TLS === "1" ? "" : launchMenu()}
    ${adminTitle("Реестр функций")}<div class="adm-checks">${scenarios.map(({ row, unreadable }) => renderScenario(row, unreadable, revision)).join("")}</div>`;
  } catch {
    status = 503;
    content =
      '<p class="lead">Реестр временно недоступен. Обнови страницу позже.</p>';
  }
  sendAdmin(
    res,
    status,
    adminShell({
      title: "Проверка платформы",
      active: "settings",
      body: `<a class="link adm-back" href="/author/settings">${workIcon("back", 18)}Настройки</a>${adminHead("Проверка платформы")}${content}`,
    }),
  );
}
