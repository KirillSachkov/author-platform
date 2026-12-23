import { AsyncLocalStorage } from "node:async_hooks";

const reads = new AsyncLocalStorage<Map<string, Promise<unknown>>>();

// One page asks for the same rights, programmes and history in several places.
// Within one reading request they are the same facts, so they are read once.
// Nothing outlives the request: the next one checks the rights again.
export function shareReads<T>(run: () => T): T {
  return reads.run(new Map(), run);
}

// Outside a reading request, as in a command or a transaction, every call reads.
export function readOnce<T>(
  key: readonly unknown[],
  read: () => Promise<T>,
): Promise<T> {
  const current = reads.getStore();
  if (!current) return read();
  const name = JSON.stringify(key);
  const known = current.get(name) as Promise<T> | undefined;
  if (known) return known;
  const fresh = read();
  current.set(name, fresh);
  return fresh;
}
