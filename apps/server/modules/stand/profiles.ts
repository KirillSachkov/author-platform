import { fork } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import {
  isProfile,
  isTrialProfile,
  profileMenu,
  profiles,
  type Profile,
} from "../../../../packages/contracts/verification-profiles.js";
import { trialView, simulationEnabled } from "./trials.js";
import { requireAuthor } from "../identity/index.js";
import {
  databaseName,
  databasePassword,
  withProfileSpace,
} from "./adapters/runs.js";

const ready = z.object({
  origin: z.url().regex(/^http:\/\/127\.0\.0\.1:\d+$/),
  publicLesson: z.uuid(),
  cookies: z.strictObject({
    guest: z.literal(""),
    recipient: z.string().min(1),
    buyer: z.string().min(1),
    member: z.string().min(1),
  }),
});
let active: Promise<z.infer<typeof ready>> | undefined;
export function openProfileSpace(prepare = false) {
  if (active) return active;
  const opening = withProfileSpace(prepare, async (id, fresh) => {
    const directory = join("/var/lib/scenarios", id);
    const child = fork(
      "tools/scenarios/runtime.mjs",
      [fresh ? "create" : "resume"],
      {
        env: {
          PGHOST: process.env.PGHOST,
          PGDATABASE: databaseName(id),
          PGUSER: databaseName(id),
          PGPASSWORD: databasePassword(id),
          REVISION: process.env.REVISION,
          SCENARIO_CHILD: "1",
          SCENARIO_SITUATION: "profiles",
          SCENARIO_ROOT: directory,
          SCENARIO_INBOX: join(directory, "mail"),
          MATERIAL_OBJECT_ROOT: join(directory, "objects"),
          BETTER_AUTH_SECRET: createHmac(
            "sha256",
            process.env.BETTER_AUTH_SECRET!,
          )
            .update(id)
            .digest("hex"),
          TELEGRAM_INTERNAL_SECRET: randomBytes(32).toString("hex"),
          TELEGRAM_ACCOUNT_URL: "/account",
          STAND_PROJECT: "profiles-" + id,
        },
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      },
    );
    child.once("exit", () => {
      if (active === opening) active = undefined;
    });
    const control = new AbortController();
    const timeout = setTimeout(() => control.abort(), 60000);
    try {
      const result = await Promise.race([
        once(child, "message", { signal: control.signal }),
        once(child, "exit", { signal: control.signal }).then(() => {
          throw Error("Profile space exited");
        }),
      ]);
      return ready.parse(result[0]);
    } catch (error) {
      child.kill();
      throw error;
    } finally {
      clearTimeout(timeout);
      control.abort();
    }
  });
  active = opening;
  void opening.catch(() => {
    if (active === opening) active = undefined;
  });
  return opening;
}
function toolbar(profile: Profile, publicLesson: string) {
  return (
    '<aside class="probar" aria-label="Проверочный профиль"><strong>Проверочный профиль · ' +
    profiles[profile] +
    '</strong><a href="/lessons/' +
    publicLesson +
    '">Открытый урок</a><form method="post" action="' +
    profileMenu +
    '/exit"><button>Вернуться в кабинет владельца</button></form></aside>'
  );
}
export async function serveProfileView(
  req: IncomingMessage,
  res: ServerResponse,
) {
  res.setHeader("cache-control", "private, no-store");
  const owner = await requireAuthor(
    new Headers({ cookie: req.headers.cookie ?? "" }),
  );
  if (!owner.ok) {
    res.writeHead(owner.status).end();
    return;
  }
  const match = /^\/internal\/profiles\/((?:trial-)?[a-z]+)(\/.*)$/.exec(
    req.url ?? "",
  );
  const selected = match?.[1];
  const trial = selected?.startsWith("trial-");
  const key = trial ? selected?.slice(6) : selected,
    path = match?.[2];
  if (
    !key ||
    !(trial ? simulationEnabled() && isTrialProfile(key) : isProfile(key)) ||
    !path ||
    path.startsWith("//") ||
    path.includes("\\") ||
    path.split("?")[0] !== new URL(path, "http://localhost").pathname
  ) {
    res.writeHead(404).end();
    return;
  }
  const learning =
    /^\/api\/v1\/(?:courses\/[\da-f-]{36}\/lessons\/[\da-f-]{36}\/progress|lessons\/[\da-f-]{36}\/(?:progress|bookmark))$/;
  if (
    req.method !== "GET" &&
    !(req.method === "POST" && key !== "guest" && learning.test(path))
  ) {
    res
      .writeHead(403, { "content-type": "application/json" })
      .end(JSON.stringify({ error: "forbidden" }));
    return;
  }
  const fixture =
    trial && isTrialProfile(key)
      ? await trialView(new Headers({ cookie: req.headers.cookie ?? "" }), key)
      : isProfile(key)
        ? await openProfileSpace(
            process.env.PLATFORM_SCENARIOS === "local",
          ).then((p) => ({
            origin: p.origin,
            cookie: p.cookies[key],
            toolbar: toolbar(key, p.publicLesson),
          }))
        : undefined;
  if (!fixture) {
    res.writeHead(410).end();
    return;
  }

  if (path === "/__prepared") {
    res.writeHead(204).end();
    return;
  }
  const inner = new URL(fixture.origin);
  const upstream = request(
    inner,
    {
      path,
      method: req.method,
      headers: {
        host: inner.host,
        origin: inner.origin,
        cookie: fixture.cookie,
        "content-type": req.headers["content-type"] ?? "",
      },
    },
    (reply) => {
      const headers: import("node:http").OutgoingHttpHeaders = {
        ...reply.headers,
        "cache-control": "private, no-store",
      };
      delete headers["set-cookie"];
      const html = reply.headers["content-type"]?.startsWith("text/html");
      if (html) {
        delete headers["content-length"];
        headers["content-security-policy"] =
          "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
      }
      res.writeHead(reply.statusCode ?? 503, headers);
      if (!html) {
        reply.pipe(res);
        return;
      }
      let body = "";
      reply.setEncoding("utf8");
      reply.on("data", (chunk: string) => {
        body += chunk;
      });
      reply.on("end", () =>
        res.end(body.replace(/<main\b[^>]*>/i, (m) => m + fixture.toolbar)),
      );
    },
  );
  upstream.on("error", () =>
    res.headersSent ? res.destroy() : res.writeHead(503).end(),
  );
  req.pipe(upstream);
}
