// Each supervised profile has its own process and database, but all share
// PostgreSQL's connection budget with the operator and background workers.
export function scenarioPool(max = 2) {
  return process.env.SCENARIO_CHILD === "1"
    ? { max, idleTimeoutMillis: 150 }
    : {};
}
