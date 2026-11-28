import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createInterface } from "node:readline";

export async function startWebFixture(apiHandler) {
  const api = createServer(apiHandler);
  api.listen(0, "127.0.0.1");
  await once(api, "listening");

  const web = spawn(process.execPath, ["dist/apps/web/web.js"], {
    env: {
      ...process.env,
      API_URL: `http://127.0.0.1:${api.address().port}`,
      PORT: "0",
      REVISION: "0".repeat(40),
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
    const [line] = await Promise.race([
      once(lines, "line", { signal: AbortSignal.timeout(3000) }),
      exited.then(([code]) => {
        throw new Error(`Web exited during startup (${code})`);
      }),
    ]);
    const port = Number(/^Web listening on (\d+)$/.exec(line)?.[1]);
    if (!port) throw new Error(`Web did not announce its port: ${line}`);
    return { url: `http://127.0.0.1:${port}`, close };
  } catch (error) {
    await close();
    throw error;
  }
}

export function json(res, status, body, headers = {}) {
  res
    .writeHead(status, { "Content-Type": "application/json", ...headers })
    .end(JSON.stringify(body));
}

export async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function accountFixture() {
  const challenges = new Map();
  const sends = new Map();
  const sessions = new Map();
  let nextSession = 0;

  return async (req, res) => {
    const session = req.headers.cookie?.match(/(?:^|; )session=([^;]+)/)?.[1];
    const account = sessions.get(session);
    switch (req.url) {
      case "/api/v1/account":
        return account
          ? json(res, 200, account)
          : json(res, 401, { error: "unauthorized" });
      case "/api/v1/author":
        if (!account) return json(res, 401, { error: "unauthorized" });
        return account.role === "author"
          ? json(res, 200, account)
          : json(res, 403, { error: "forbidden" });
      case "/api/v1/auth/request-code": {
        const { email } = await readJson(req);
        const count = (sends.get(email) ?? 0) + 1;
        sends.set(email, count);
        challenges.set(email, count === 1 ? "012345" : "654321");
        return json(res, 200, {});
      }
      case "/api/v1/auth/sign-in": {
        const { email, code } = await readJson(req);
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
          {},
          {
            "Set-Cookie": `session=${session}; Path=/; HttpOnly; SameSite=Lax`,
          },
        );
      }
      case "/api/v1/auth/sign-out":
        sessions.delete(session);
        return json(
          res,
          200,
          {},
          {
            "Set-Cookie": "session=; Path=/; HttpOnly; Max-Age=0",
          },
        );
      default:
        return json(res, 404, { error: "not_found" });
    }
  };
}
