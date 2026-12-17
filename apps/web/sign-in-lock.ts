// A second request must carry the cookie of any sign-in that has just won
// in another tab. Only a deadline (no identity or login proof) is persisted.
const name = "cabinet-sign-in";
export class SignInBusy extends Error {}

function openLock() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("lock");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(new Error("Sign-in lock unavailable", { cause: request.error }));
  });
}

// Read and write in the same exclusive transaction. The deadline frees a
// lock left by a closed tab even if its finally block never ran.
function updateLock(db: IDBDatabase, release?: number) {
  return new Promise<number>((resolve, reject) => {
    const transaction = db.transaction("lock", "readwrite");
    const store = transaction.objectStore("lock");
    const current = store.get(name);
    let deadline = 0;
    current.onsuccess = () => {
      const value: unknown = current.result;
      if (release !== undefined) {
        if (value === release) store.delete(name);
      } else if (typeof value !== "number" || value <= Date.now()) {
        deadline = Date.now() + 60000;
        store.put(deadline, name);
      }
    };
    transaction.onabort = () =>
      reject(
        new Error("Sign-in lock interrupted", { cause: transaction.error }),
      );
    transaction.oncomplete = () => resolve(deadline);
  });
}

export async function withSignInLock<T>(
  send: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (navigator.locks)
    return navigator.locks.request(name, signal ? { signal } : {}, send);
  const db = await openLock();
  try {
    const deadline = await updateLock(db);
    if (!deadline) throw new SignInBusy();
    try {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      return await send();
    } finally {
      // Storage can be revoked while the API is replying. Never repeat a
      // successful login because its short-lived browser lock could not clear.
      await updateLock(db, deadline).catch(() => undefined);
    }
  } finally {
    db.close();
  }
}
