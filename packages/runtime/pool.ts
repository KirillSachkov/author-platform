import { scenarioPool } from "./scenario-pool.js";

// All pools of the API, the worker and the operator share the 100 connections of
// PostgreSQL. A pool of ten per module let one burst of readers take them all, and
// every page then failed. Give a pool more only within that common budget:
// tests/pool-budget.test.ts adds them up.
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
