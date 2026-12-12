import { z } from "zod";
import type { IncomingMessage, ServerResponse } from "node:http";
import { TLSSocket } from "node:tls";
import {
  isTrialAction,
  isTrialProfile,
  simulationApi,
  trialForm,
  trialProfiles,
  profileMenu,
} from "../../packages/contracts/verification-profiles.js";
import { hasSameOrigin } from "./auth-proxy.js";
import { closedPage, sendAdmin } from "./admin-shell.js";

export const trialsEnabled =
  process.env.PLATFORM_VERIFICATION === "local" && !process.env.SCENARIO_CHILD;
export function trialMenu() {
  if (!trialsEnabled) return "";
  return `<section class="card adm-stack adm-after"><h2 class="h2">Годовой цикл</h2><p class="lead">Отдельный сеанс для каждого профиля. Управляй временем и ответами тестового банка на страницах ученика. Через 20 минут без действий данные сеанса удалятся.</p><div class="rows">${Object.entries(
    trialProfiles,
  )
    .map(
      ([key, title]) =>
        `<form class="row" method="post" action="${trialForm}${key}/open"><span class="rt"><span class="rtt">${title}</span></span><button class="btn sm pri" aria-label="Начать проверку «${title}»">Начать</button></form>`,
    )
    .join(
      "",
    )}</div><a class="link" href="/author/verification#check-113">Реестр проверок</a></section>`;
}
export async function serveTrial(req: IncomingMessage, res: ServerResponse) {
  res.setHeader("cache-control", "private, no-store");
  const path = req.url ?? "";
  const api = path.startsWith(simulationApi);
  const [role, action, formKey, ...extra] = path
    .slice((api ? simulationApi : trialForm).length)
    .split("/");
  if (
    !trialsEnabled ||
    req.method !== "POST" ||
    !role ||
    !isTrialProfile(role) ||
    !action ||
    !isTrialAction(action) ||
    (formKey !== undefined && (api || action === "open")) ||
    extra.length
  ) {
    res.writeHead(404).end();
    return;
  }
  const authorization = api && req.headers.authorization;
  if (!authorization && !hasSameOrigin(req)) {
    res.writeHead(403).end();
    return;
  }
  const operation = api ? req.headers["idempotency-key"] : formKey;
  if (action !== "open" && !z.uuid().safeParse(operation).success) {
    res.writeHead(400).end();
    return;
  }
  const headers = new Headers(
    authorization ? { authorization } : { cookie: req.headers.cookie ?? "" },
  );
  if (typeof operation === "string") headers.set("idempotency-key", operation);
  const reply = await fetch(
    new URL(simulationApi + role + "/" + action, process.env.API_URL),
    {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(65000),
      redirect: "error",
    },
  );
  if (api) {
    res
      .writeHead(reply.status, { "content-type": "application/json" })
      .end(await reply.text());
    return;
  }
  if (!reply.ok) {
    sendAdmin(
      res,
      reply.status,
      closedPage(
        "Проверка недоступна",
        "Вернись к профилям и проверь состояние сеанса.",
      ),
    );
    return;
  }
  const secure = req.socket instanceof TLSSocket ? "; Secure" : "";
  const exit = action === "finish";
  res
    .writeHead(303, {
      location: exit ? profileMenu : "/",
      "set-cookie":
        "platform_profile=" +
        (exit ? "; Max-Age=0" : "trial-" + role) +
        "; Path=/; HttpOnly; SameSite=Lax" +
        secure,
    })
    .end();
}
