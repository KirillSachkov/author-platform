import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import type {
  IncomingMessage,
  OutgoingHttpHeaders,
  ServerResponse,
} from "node:http";
import { createInterface } from "node:readline";

import type { AccountView } from "../packages/contracts/identity.js";

type ApiHandler = (req: IncomingMessage, res: ServerResponse) => unknown;

export async function startWebFixture(
  apiHandler: ApiHandler,
  env: NodeJS.ProcessEnv = {},
) {
  const api = createServer((req, res) => {
    Promise.resolve()
      .then(() => apiHandler(req, res))
      .catch((error: unknown) => {
        res.destroy(error instanceof Error ? error : new Error(String(error)));
      });
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  const address = api.address();
  assert(address && typeof address === "object");

  // An isolated run listens through its supervisor (tools/scenarios/runtime.mjs).
  const entry = env.SCENARIO_CHILD
    ? [
        "--input-type=module",
        "-e",
        'const {webServer}=await import("./dist/apps/web/web.js");webServer.listen(0,"127.0.0.1",()=>console.log("Web listening on "+webServer.address().port))',
      ]
    : ["dist/apps/web/web.js"];
  const web = spawn(process.execPath, entry, {
    env: {
      ...process.env,
      API_URL: `http://127.0.0.1:${address.port}`,
      PORT: "0",
      REVISION: "0".repeat(40),
      PLATFORM_VERIFICATION: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const exited = once(web, "exit");
  const lines = createInterface({ input: web.stdout });
  async function close() {
    web.kill();
    await exited;
    await new Promise((resolve) => api.close(resolve));
  }

  try {
    const startup: unknown[] = await Promise.race([
      once(lines, "line", { signal: AbortSignal.timeout(3000) }),
      exited.then(([code]) => {
        throw new Error(`Web exited during startup (${code})`);
      }),
    ]);
    const line = String(startup[0]);
    const port = Number(/^Web listening on (\d+)$/.exec(line)?.[1]);
    if (!port) throw new Error(`Web did not announce its port: ${line}`);
    return { url: `http://127.0.0.1:${port}`, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export function json(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: OutgoingHttpHeaders = {},
) {
  res
    .writeHead(status, { "Content-Type": "application/json", ...headers })
    .end(JSON.stringify(body));
}

export async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req.iterator() as AsyncIterable<Buffer>) {
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export function accountFixture() {
  const challenges = new Map<string, string>();
  const sends = new Map<string, number>();
  const sessions = new Map<string, AccountView>();
  let nextSession = 0;

  return async (req: IncomingMessage, res: ServerResponse) => {
    const session = req.headers.cookie?.match(/(?:^|; )session=([^;]+)/)?.[1];
    const account = session === undefined ? undefined : sessions.get(session);
    switch (req.url) {
      case "/api/v1/account":
        return account
          ? json(res, 200, account)
          : json(res, 401, { error: "unauthorized" });
      case "/api/v1/auth/telegram/link":
        return account
          ? json(res, 200, { telegramId: null })
          : json(res, 401, { error: "unauthorized" });
      case "/api/v1/author":
        if (!account) return json(res, 401, { error: "unauthorized" });
        return account.role === "author"
          ? json(res, 200, account)
          : json(res, 403, { error: "forbidden" });
      case "/api/v1/auth/request-code": {
        const body = await readJson(req);
        assert(body && typeof body === "object" && "email" in body);
        const { email } = body;
        assert(typeof email === "string");
        const count = (sends.get(email) ?? 0) + 1;
        sends.set(email, count);
        challenges.set(email, count === 1 ? "012345" : "654321");
        return json(res, 200, { ok: true });
      }
      case "/api/v1/auth/sign-in": {
        const body = await readJson(req);
        assert(
          body && typeof body === "object" && "email" in body && "code" in body,
        );
        const { email, code } = body;
        assert(typeof email === "string" && typeof code === "string");
        if (challenges.get(email) !== code) {
          return json(res, 400, { error: "invalid_code" });
        }
        challenges.delete(email);
        const role = email === "author@example.test" ? "author" : "buyer";
        const session = String(++nextSession);
        sessions.set(session, { accountId: `fixture-${role}`, email, role });
        return json(
          res,
          200,
          { ok: true },
          {
            "Set-Cookie": `session=${session}; Path=/; HttpOnly; SameSite=Lax`,
          },
        );
      }
      case "/api/v1/auth/sign-out":
        if (session !== undefined) sessions.delete(session);
        return json(
          res,
          200,
          { ok: true },
          {
            "Set-Cookie": "session=; Path=/; HttpOnly; Max-Age=0",
          },
        );
      default:
        return json(res, 404, { error: "not_found" });
    }
  };
}
