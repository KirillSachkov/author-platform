import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { TLSSocket } from "node:tls";
import {
  isProfile,
  profileMenu,
  profiles,
} from "../../packages/contracts/verification-profiles.js";
import { hasSameOrigin, readAuthorAccess } from "./auth-proxy.js";

export function profileSelection(req: IncomingMessage) {
  return (req.headers.cookie ?? "")
    .split(/;\s*/)
    .find((s) => s.startsWith("platform_profile="))
    ?.slice("platform_profile=".length);
}
export const profileLink =
  '<a href="' + profileMenu + '">Проверочные профили</a>';

export async function serveProfile(req: IncomingMessage, res: ServerResponse) {
  const path = req.url ?? "/";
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
    res.writeHead(access).end();
    return;
  }
  if (path === profileMenu && req.method === "GET") {
    res
      .writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-security-policy":
          "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'",
      })
      .end(
        '<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/cabinet.css"><title>Проверочные профили</title><main><h1>Проверочные профили</h1><p>У каждого профиля свои учебные данные. Прогресс сохраняется после выхода.</p>' +
          Object.entries(profiles)
            .map(
              ([key, title]) =>
                '<form method="post" action="' +
                profileMenu +
                "/" +
                key +
                '"><button>' +
                title +
                "</button></form>",
            )
            .join("") +
          '<a href="/">На главную</a></main></html>',
      );
    return;
  }
  if (path.startsWith(profileMenu + "/")) {
    const key = path.slice(profileMenu.length + 1);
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
      );
      if (prepared.status !== 204) {
        res
          .writeHead(prepared.status >= 400 ? prepared.status : 503, {
            "content-type": "text/plain; charset=utf-8",
          })
          .end("Проверочный профиль не подготовлен или временно недоступен.");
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
  if (!profile || !isProfile(profile)) {
    res.writeHead(403).end();
    return;
  }
  const upstream = request(
    new URL(process.env.API_URL!),
    {
      path: "/internal/profiles/" + profile + path,
      method: req.method,
      headers: {
        cookie: req.headers.cookie ?? "",
        "content-type": req.headers["content-type"] ?? "",
      },
    },
    (reply) => {
      res.writeHead(reply.statusCode ?? 503, reply.headers);
      reply.pipe(res);
    },
  );
  upstream.on("error", () =>
    res.headersSent ? res.destroy() : res.writeHead(503).end(),
  );
  req.pipe(upstream);
}
