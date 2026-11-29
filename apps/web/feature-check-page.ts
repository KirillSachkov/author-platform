import type { IncomingMessage, ServerResponse } from "node:http";
import { readAuthorAccess } from "./auth-proxy.js";
import {
  forRevision,
  readFeatureChecks,
  revisionSchema,
} from "./feature-check-registry.js";
import type { Scenario } from "./feature-check-registry.js";
import { escapeHtml } from "./html.js";

export const verificationRoute = "/author/verification";
export const verificationEnabled =
  process.env.PLATFORM_VERIFICATION === "local";
export const verificationLink = `<a href="${verificationRoute}">Проверка платформы</a>`;

import {
  scenarioControl,
  situations,
} from "../../packages/contracts/scenarios.js";

function launchMenu() {
  const cards = Object.entries(situations).map(
    ([key, row]) =>
      `<article><h2>${row.title}</h2><p>${row.role} · ${row.initial}</p><p>${row.steps}</p>
    <form method="post" action="${scenarioControl}/start/${key}"><button>Начать</button></form></article>`,
  );
  return `<section><h2>Готовые ситуации</h2><p><a href="${scenarioControl}">Открыть незаконченный прогон</a></p>${cards.join("")}</section>`;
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

function layout(title: string, content: string) {
  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Авторская платформа</title>
<style>
  :root { color-scheme: light; font: 16px/1.55 system-ui,sans-serif; color: #202c28; background: #f7f8f4 }
  body { margin: 0 }
  main { max-width: 58rem; margin: auto; padding: 1rem clamp(1rem,4vw,2.5rem) 3rem; overflow-wrap: anywhere }
  nav { display: flex; flex-wrap: wrap; gap: 0 1.25rem }
  a { color: #23583f; text-underline-offset: .2em }
  nav a, summary { min-height: 44px; align-content: center }
  summary { cursor: pointer }
  :focus-visible { outline: 3px solid #286747; outline-offset: 3px }
  h1 { font: normal clamp(2rem,6vw,3.5rem)/1.1 Georgia,serif }
  h2 { font-size: 1.25rem; margin: 0 }
  h3 { font-size: 1rem; margin-bottom: .25rem }
  p, ol, ul { margin-block: .35rem .75rem }
  article { border: 1px solid #d9dfd5; background: #fff; border-radius: .8rem; padding: clamp(1rem,4vw,1.6rem); margin-top: .9rem }
  article header { display: flex; flex-wrap: wrap; gap: .2rem .8rem; align-items: baseline; margin-bottom: .8rem }
  .status { font-weight: 650; color: #4c5d53 }
  [data-status="passed"] { color: #23583f }
  [data-status="failed"], .warning { color: #943028 }
  li + li { margin-top: .3rem }
</style>
</head>
<body><main>
<nav aria-label="Навигация"><a href="/">На главную</a><a href="/account">Личный кабинет</a></nav>
<h1>${title}</h1>
${content}
</main></body></html>`;
}

function renderTarget(row: Scenario) {
  const value = escapeHtml(row.target.value);
  if (row.target.kind === "route" && row.status === "available") {
    return `<a href="${value}"><code>${value}</code></a>`;
  }
  const label = { route: "Маршрут", command: "Команда", mcp: "Действие MCP" }[
    row.target.kind
  ];
  return `<strong>${label}</strong> <code>${value}</code>`;
}

function renderReference(reference: Scenario["evidence"][number]["reference"]) {
  const safe = escapeHtml(reference.value);
  return reference.kind === "link" ? `<a href="${safe}">${safe}</a>` : safe;
}

function renderEvidence(entry: Scenario["evidence"][number]) {
  return `<li><strong>${statuses[entry.result]} · ${providers[entry.provider]}</strong>
  <p>${escapeHtml(entry.actual)}</p>
  <p><time>${entry.date}</time> · <code>${entry.revision}</code> · ${renderReference(entry.reference)}</p></li>`;
}

function renderAcceptance(entry: Scenario["ownerAcceptance"][number]) {
  return `<li>${decisions[entry.result]} · <time>${entry.date}</time> ·
  <code>${entry.revision}</code> · ${renderReference(entry.reference)}</li>`;
}

export function renderScenario(
  row: Scenario,
  unreadable: boolean,
  revision: string,
) {
  const technical = forRevision(row.evidence, revision);
  const owner = forRevision(row.ownerAcceptance, revision);
  const latestByProvider = Object.keys(providers).map((provider) =>
    technical.current.find((entry) => entry.provider === provider),
  );
  let status: keyof typeof statuses = row.status;
  if (row.status === "available" && !unreadable && technical.current.length) {
    status = latestByProvider.some((entry) => entry?.result === "failed")
      ? "failed"
      : "passed";
  }

  return `<article id="check-${row.issue}">
<header><h2>${escapeHtml(row.title)}</h2><a href="https://github.com/KirillSachkov/author-platform/issues/${row.issue}">#${row.issue}</a>
<span class="status" data-status="${status}">${statuses[status]}</span></header>
<p><strong>Роль</strong> ${escapeHtml(row.role)}</p>
<p>${renderTarget(row)}</p>
<ol>${row.steps.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}</ol>
<p><strong>Ожидаемый результат</strong> ${escapeHtml(row.expected)}</p>
<h3>Техническая проверка</h3>
${unreadable ? '<p class="warning">Не удалось прочитать локальное доказательство.</p>' : ""}
${technical.current.length ? `<ul>${technical.current.map(renderEvidence).join("")}</ul>` : "<p>Для этой ревизии доказательств пока нет.</p>"}
${technical.historical.length ? `<details><summary>${technical.current.length ? "Проверки прежних сборок" : "Нужна повторная проверка · прежние сборки"}</summary><ul>${technical.historical.map(renderEvidence).join("")}</ul></details>` : ""}
<h3>Личная приёмка</h3>
${owner.current.length ? `<ul>${owner.current.map(renderAcceptance).join("")}</ul>` : "<p>Личная приёмка ожидается.</p>"}
${owner.historical.length ? `<details><summary>Отметки владельца для прежних сборок</summary><ul>${owner.historical.map(renderAcceptance).join("")}</ul></details>` : ""}
</article>`;
}

export async function serveFeatureChecks(
  req: IncomingMessage,
  res: ServerResponse,
) {
  const access = await readAuthorAccess(req.headers.cookie);
  let status: number = access;
  let content: string;
  if (access === 200) {
    try {
      const revision = revisionSchema.parse(process.env.REVISION);
      const scenarios = await readFeatureChecks(
        process.env.PLATFORM_VERIFICATION_EVIDENCE,
      );
      content = `<p>Ревизия стенда<br><code>${revision}</code></p>
      ${process.env.STAND_TLS === "1" ? "" : launchMenu()}
      ${scenarios.map(({ row, unreadable }) => renderScenario(row, unreadable, revision)).join("")}`;
    } catch {
      status = 503;
      content = "<p>Реестр временно недоступен. Обнови страницу позже.</p>";
    }
  } else {
    const message = {
      401: "Войди в личный кабинет по почте.",
      403: "Эта страница доступна автору.",
      503: "Не удалось проверить доступ. Обнови страницу позже.",
    }[access];
    content = `<p>${message}</p>`;
  }

  res
    .writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
    })
    .end(layout("Проверка платформы", content));
}
