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

const buyerCabinet = {
  email: "buyer@example.test",
  author: false,
  club: { expires: null, previous: null },
  mine: 0,
  lives: false,
  navigator: false,
  courses: [],
};
export const asBuyer = { headers: { cookie: "session=buyer" } };
// Answers for a person who has signed in, together with `asBuyer`.
export const startBuyerFixture: typeof startWebFixture = (handler, env) =>
  startWebFixture(
    (req, res) =>
      req.url === "/api/v1/courses/cabinet"
        ? json(res, 200, buyerCabinet)
        : handler(req, res),
    env,
  );
