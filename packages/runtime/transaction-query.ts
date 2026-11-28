// Module adapters can read their own data in the caller's PostgreSQL transaction.
export type TransactionQuery = <Row extends Record<string, unknown>>(
  statement: string,
  parameters?: unknown[],
) => Promise<{ rows: Row[] }>;
