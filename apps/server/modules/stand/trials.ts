import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { randomBytes, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { authorizeAuthor } from "../delegation/index.js";
import { sessionIdentity } from "../identity/index.js";
import {
  abandonedTrials,
  startTrialDatabase,
  resetDatabase,
  forgetTrial,
  databaseName,
  databasePassword,
} from "./adapters/runs.js";
import {
  simulationApi,
  trialActions,
  trialForm,
  trialProfiles,
  isTrialProfile,
  isTrialAction,
  type TrialProfile,
  type TrialAction,
} from "../../../../packages/contracts/verification-profiles.js";

const state = z.strictObject({
  now: z.iso.datetime(),
  active: z.boolean(),
  expires: z.iso.datetime().nullable(),
  amount: z.int().positive(),
  remaining: z.int().nonnegative().optional(),
  charges: z.int().nonnegative().optional(),
  due: z.iso.datetime().nullable().optional(),
  payment: z.enum(["none", "pending", "paid", "failed", "refunded"]),
  actions: z.array(
    z.custom<TrialAction>((v) => typeof v === "string" && isTrialAction(v)),
  ),
});
const fixture = z.strictObject({
  origin: z.url().regex(/^http:\/\/127\.0\.0\.1:\d+$/),
  publicLesson: z.uuid(),
  cookie: z.string(),
  state,
});
type Trial = z.infer<typeof fixture> & {
  child: ChildProcess;
  id: string;
  last: number;
  operation: string;
  previous?: { operation: string; action: TrialAction };
};
const trials = new Map<string, Trial>();
const root = "/var/lib/scenarios";
let pending = Promise.resolve();
let initialized = false;
function exclusive<T>(work: () => Promise<T>) {
  const result = pending.then(work);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}
async function dispose(id: string, child?: ChildProcess) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }
  await resetDatabase(id, false);
  await rm(join(root, id), { recursive: true, force: true });
  await forgetTrial(id);
}
async function sweep() {
  for (const [key, trial] of trials) {
    if (
      trial.last + 1200000 <= Date.now() ||
      trial.child.exitCode !== null ||
      trial.child.signalCode !== null
    ) {
      await dispose(trial.id, trial.child);
      trials.delete(key);
    }
  }
}
async function receive(child: ChildProcess) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const messages: unknown[] = await Promise.race([
      once(child, "message", { signal: controller.signal }),
      once(child, "exit", { signal: controller.signal }).then(() => {
        throw Error("Trial ended");
      }),
    ]);
    return messages[0];
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}
async function create(role: TrialProfile): Promise<Trial> {
  const id = randomUUID();
  const directory = join(root, id);
  let child;
  try {
    await startTrialDatabase(id);
    child = fork("tools/scenarios/runtime.mjs", ["create"], {
      env: {
        PGHOST: process.env.PGHOST,
        PGDATABASE: databaseName(id),
        PGUSER: databaseName(id),
        PGPASSWORD: databasePassword(id),
        REVISION: process.env.REVISION,
        SCENARIO_CHILD: "1",
        SCENARIO_SITUATION: "trial",
        TRIAL_ROLE: role,
        SCENARIO_ROOT: directory,
        SCENARIO_INBOX: join(directory, "mail"),
        MATERIAL_OBJECT_ROOT: join(directory, "objects"),
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
        TELEGRAM_INTERNAL_SECRET: randomBytes(32).toString("hex"),
        TELEGRAM_ACCOUNT_URL: "/account",
        STAND_PROJECT: "trial-" + id,
      },
      stdio: ["ignore", "ignore", "inherit", "ipc"],
    });
    return {
      ...fixture.parse(await receive(child)),
      id,
      child,
      last: Date.now(),
      operation: randomUUID(),
    };
  } catch (error) {
    await dispose(id, child);
    throw error;
  }
}
async function session(headers: Headers, role: TrialProfile) {
  const owner = await authorizeAuthor(headers);
  if (owner instanceof Response) return owner;
  const credential = owner.fingerprint ?? (await sessionIdentity(headers));
  if (!credential) return new Response(null, { status: 401 });
  return JSON.stringify([owner.accountId, role, credential]);
}
export function simulationEnabled() {
  return (
    process.env.PLATFORM_VERIFICATION === "local" && !process.env.SCENARIO_CHILD
  );
}

export async function handleTrial(req: Request) {
  const [role, action, ...extra] = new URL(req.url).pathname
    .slice(simulationApi.length)
    .split("/");
  if (
    !simulationEnabled() ||
    req.method !== "POST" ||
    !role ||
    !isTrialProfile(role) ||
    !action ||
    !isTrialAction(action) ||
    extra.length
  )
    return new Response(null, { status: 404 });
  const key = await session(req.headers, role);
  if (key instanceof Response) return key;
  const operation = req.headers.get("idempotency-key");
  if (action !== "open" && !z.uuid().safeParse(operation).success)
    return Response.json({ error: "operation_required" }, { status: 400 });
  return exclusive(async () => {
    if (!initialized) {
      for (const row of await abandonedTrials()) await dispose(row.id);
      setInterval(
        () =>
          void exclusive(sweep).catch(() =>
            console.error("Trial cleanup unavailable"),
          ),
        60000,
      ).unref();
      initialized = true;
    }
    await sweep();
    let trial = trials.get(key);
    const replay =
      trial?.previous?.operation === operation &&
      trial?.previous?.action === action;
    if (action !== "open" && !replay && operation !== trial?.operation) {
      if (!trial && action === "finish")
        return Response.json({ finished: true });
      return Response.json(
        { error: "stale_operation" },
        { status: trial ? 409 : 410 },
      );
    }
    if (!replay && (action === "reset" || action === "finish")) {
      if (trial) await dispose(trial.id, trial.child);
      trials.delete(key);
      trial = undefined;
      if (action === "finish") return Response.json({ finished: true });
    }
    if (!trial) {
      if (action !== "open" && action !== "reset")
        return Response.json({ error: "expired" }, { status: 410 });
      if (trials.size >= 12)
        return Response.json({ error: "busy" }, { status: 503 });
      trial = await create(role);
      trials.set(key, trial);
    } else if (!replay && action !== "open") {
      if (!trial.state.actions.includes(action))
        return Response.json({ error: "unavailable" }, { status: 409 });
      try {
        trial.child.send(action);
        trial.state = state.parse(await receive(trial.child));
      } catch (error) {
        await dispose(trial.id, trial.child);
        trials.delete(key);
        throw error;
      }
    }
    if (!replay && operation && action !== "open") {
      trial.previous = { operation, action };
      trial.operation = randomUUID();
    }
    trial.last = Date.now();
    return Response.json({
      revision: process.env.REVISION,
      role,
      operation: trial.operation,
      ...trial.state,
    });
  });
}
const paymentLabel = {
  none: "Без оплаты",
  paid: "Оплачено",
  pending: "Ожидаем ответ",
  failed: "Банк отказал",
  refunded: "Возврат подтверждён",
};
export async function trialView(headers: Headers, role: TrialProfile) {
  if (!simulationEnabled()) return;
  const key = await session(headers, role);
  if (key instanceof Response) return;
  const trial = trials.get(key);
  if (!trial || trial.last + 1200000 <= Date.now()) return;
  trial.last = Date.now();
  const { now, payment, amount, actions } = trial.state;
  const controls: TrialAction[] = [...actions, "reset", "finish"];
  const toolbar = `<aside class="probar trial"><details><summary>Проверка · ${trialProfiles[role]} · ${now.slice(0, 10)} UTC</summary>
  <p>${paymentLabel[payment]} · ${trial.state.active ? "Клуб доступен" : "Нет членства"}</p>
  ${actions.includes("pay") ? `<p>Следующий год · ${amount / 100} ₽</p>` : ""}
  ${trial.state.due !== undefined ? `<p>${trial.state.due ? `Продление ${trial.state.due.slice(0, 10)} · ${amount / 100} ₽ · Льготных платежей осталось ${trial.state.remaining}` : "Продление отключено"}</p>` : ""}
  <div class="trial-actions">${controls.map((action) => `<form method="post" action="${trialForm}${role}/${action}/${trial.operation}"><button>${trialActions[action]}</button></form>`).join("")}</div></details>
  <a href="/lessons/${trial.publicLesson}">Открытый урок</a><form method="post" action="/author/profiles/exit"><button>К профилям</button></form></aside>`;
  return { origin: trial.origin, cookie: trial.cookie, toolbar };
}
