import { scenarioPool } from "./scenario-pool.js";

// PostgreSQL has 100 connections. A pool of ten per module let one burst of readers take
// them all, and every page then failed. The pools of the API, all full, now leave the
// rest to the worker, which seldom needs more than ten, and to the operator. Give a pool more
// only within that budget: tests/pool-budget.test.ts adds up the pools of the API.
export function poolSettings(max: number, scenarioMax?: number) {
  return {
    max,
    // A request waits for its turn and is then refused. It never waits forever.
    connectionTimeoutMillis: 5000,
    allowExitOnIdle: true,
    ...scenarioPool(scenarioMax),
  };
}

interface Emitter {
  on(event: "error", listener: (error: Error) => void): unknown;
}
// PostgreSQL drops its connections when it restarts. Without a listener that event ends
// the whole process. The pool itself listens to idle connections only and reports them;
// one inside a transaction needs its own listener, and its query fails as usual.
export function guarded<
  P extends Emitter & {
    on(event: "connect", listener: (client: Emitter) => void): unknown;
  },
>(pool: P): P {
  const report = (error: Error) => {
    console.error("Database connection lost:", error.message);
  };
  pool.on("error", report);
  pool.on("connect", (client) => {
    client.on("error", report);
  });
  return pool;
}
