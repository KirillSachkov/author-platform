import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { TLSSocket } from "node:tls";
import {
  isProfile,
  profileMenu,
  profiles,
  isTrialProfile,
} from "../../packages/contracts/verification-profiles.js";
import {
  adminHead,
  adminShell,
  closedPage,
  sendAdmin,
  sendClosed,
} from "./admin-shell.js";
import { trialMenu, trialsEnabled } from "./trial-gateway.js";
import { workIcon } from "./graphics.js";
import { hasSameOrigin, readAuthorAccess } from "./auth-proxy.js";

// An isolated run has no profiles of its own.
export const profilesEnabled = !process.env.SCENARIO_CHILD;
const pathOf = (req: IncomingMessage) => (req.url ?? "/").split("?")[0] ?? "";
export function isProfileRoute(req: IncomingMessage) {
  const path = pathOf(req);
  return path === profileMenu || path.startsWith(profileMenu + "/");
}
export function refuseProfiles(res: ServerResponse) {
  sendAdmin(
    res,
    404,
    closedPage(
      "Проверочные профили недоступны",
      "Они открываются из кабинета владельца.",
    ),
  );
}
export function profileSelection(req: IncomingMessage) {
  return (req.headers.cookie ?? "")
    .split(/;\s*/)
    .find((s) => s.startsWith("platform_profile="))
    ?.slice("platform_profile=".length);
}

export async function serveProfile(req: IncomingMessage, res: ServerResponse) {
  const path = pathOf(req);
  res.setHeader("cache-control", "private, no-store");
  if (req.method !== "GET" && !hasSameOrigin(req)) {
    res.writeHead(403).end();
    return;
  }
  const access = await readAuthorAccess(req.headers.cookie);
  if (access !== 200) {
    if (access !== 503 && profileSelection(req) !== undefined)
      res.setHeader(
        "set-cookie",
        "platform_profile=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax",
      );
    if (req.method === "GET") sendClosed(res, access);
    else res.writeHead(access).end();
    return;
  }
  if (path === profileMenu && req.method === "GET") {
    sendAdmin(
      res,
      200,
      adminShell({
        title: "Проверочные профили",
        active: "settings",
        narrow: true,
        body: `<a class="link adm-back" href="/author/settings">${workIcon("back", 18)}Настройки</a>${adminHead("Проверочные профили")}<p class="lead adm-after">У каждого профиля свои учебные данные. Прогресс сохраняется после выхода.</p><div class="rows adm-after">${Object.entries(
          profiles,
        )
          .map(
            ([key, title]) =>
              `<form class="row" method="post" action="${profileMenu}/${key}"><span class="pl">${workIcon(key === "member" ? "crown" : "users", 18)}</span><span class="rt"><span class="rtt">${title}</span></span><button class="btn sm sec" aria-label="Открыть профиль «${title}»">Открыть</button></form>`,
          )
          .join("")}</div>${trialMenu()}`,
      }),
    );
    return;
  }
  if (path.startsWith(profileMenu + "/")) {
    const key = path.slice(profileMenu.length + 1);
    if (req.method === "GET" && (!key || key === "exit" || isProfile(key))) {
      res.writeHead(303, { location: profileMenu }).end();
      return;
    }
    if (req.method !== "POST" || (key !== "exit" && !isProfile(key))) {
      res.writeHead(404).end();
      return;
    }
    if (key !== "exit") {
      const prepared = await fetch(
        new URL(
          "/internal/profiles/" + key + "/__prepared",
          process.env.API_URL,
        ),
        {
          headers: { cookie: req.headers.cookie ?? "" },
          redirect: "error",
          signal: AbortSignal.timeout(65000),
        },
      ).catch(() => null);
      if (prepared?.status !== 204) {
        sendAdmin(
          res,
          prepared && prepared.status >= 400 ? prepared.status : 503,
          adminShell({
            title: "Проверочные профили",
            active: "settings",
            narrow: true,
            body: `${adminHead(profiles[key])}<div class="card adm-stack"><p class="lead">Проверочный профиль не подготовлен или временно недоступен.</p><a class="btn pri auto" href="${profileMenu}">К проверочным профилям</a></div>`,
          }),
        );
        return;
      }
    }
    const secure = req.socket instanceof TLSSocket ? "; Secure" : "";
    res
      .writeHead(303, {
        location: key === "exit" ? profileMenu : "/",
        "set-cookie":
          "platform_profile=" +
          (key === "exit" ? "; Max-Age=0" : key) +
          "; Path=/; HttpOnly; SameSite=Lax" +
          secure,
      })
      .end();
    return;
  }
  const profile = profileSelection(req);
  if (
    !profile ||
    !(
      isProfile(profile) ||
      (trialsEnabled &&
        profile.startsWith("trial-") &&
        isTrialProfile(profile.slice(6)))
    )
  ) {
    res.writeHead(403).end();
    return;
  }
  const upstream = request(
    new URL(process.env.API_URL!),
    {
      path: "/internal/profiles/" + profile + (req.url ?? "/"),
      method: req.method,
      headers: {
        cookie: req.headers.cookie ?? "",
        "content-type": req.headers["content-type"] ?? "",
      },
    },
    (reply) => {
      if (
        profile.startsWith("trial-") &&
        reply.statusCode === 410 &&
        req.method === "GET" &&
        !path.startsWith("/api/")
      ) {
        reply.resume();
        res
          .writeHead(303, {
            "set-cookie":
              "platform_profile=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax",
            location: profileMenu,
          })
          .end();
        return;
      }
      res.writeHead(reply.statusCode ?? 503, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.on("error", () =>
    res.headersSent ? res.destroy() : res.writeHead(503).end(),
  );
  req.pipe(upstream);
}
